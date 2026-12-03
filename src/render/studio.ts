// The interactive three.js studio. It owns one WebGL context, one scene lit
// by an environment map (and, for phones, two near lamps), an orthographic
// camera with orbit controls, and at most one device model. The UI drives it imperatively through a ref.

import {
  ACESFilmicToneMapping,
  Box3,
  CustomToneMapping,
  DoubleSide,
  type Group,
  type Material,
  type Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  Object3D,
  OrthographicCamera,
  PMREMGenerator,
  PointLight,
  Quaternion,
  Scene,
  SRGBColorSpace,
  type Texture,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { EXRLoader } from "three/addons/loaders/EXRLoader.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { ACCESSORY_PRIM } from "../export/usdz.ts";
import type {
  AccessoryFinish,
  AccessorySlot,
  AccessorySpec,
  CameraView,
  ModelSpec,
  PartColors,
} from "../model/catalog.ts";
import { applyAccessoryFinish, disposeAccessory, loadAccessory, useAccessoryLight } from "./accessories.ts";
import { applyColorRecipe, loadColorRecipe, type RecipeColours } from "./color-recipe.ts";
import { type CameraPose, cameraPoseForView } from "./framing.ts";
import { applyFinishes, decodeModelTextures, disposeModel, prepareLiveMaterials } from "./materials.ts";
import { applyNeoHinge } from "./neo-hinge.ts";
import { loadObjectStudio, type ObjectStudio, useObjectStudioShading } from "./object-studio.ts";
import { installRealityKitSpecularFilter, installRealityKitToneMapping } from "./realitykit-tone.ts";
import {
  disposeLightScene,
  lightRotationFor,
  NEAR_LIGHT,
  type NearLightLevels,
  nearLightPosition,
  studioLightScene,
} from "./studio-light.ts";
import { USDLoader } from "./usd-loader.ts";

// Phones are lit the way Apple's own viewer lights them: our object studio (tooling/cmf-studio-light.mjs, rebuilt
// to the light positions and levels of RealityKit's object-mode studio, AR Quick Look's) under RealityKit's tone
// curve (realitykit-tone.ts), turning with the camera. The MacBook keeps the AR scene's EXR it was tuned under: its
// lid is a near-level mirror, and nothing measured says otherwise. RoomEnvironment is the fallback when a map fails:
// a generic room is the wrong light, which is visibly better than none for a metal.
// For comparison only: `?light=studio`, the earlier product studio fitted to Store photos (studio-light.ts, with
// its lamps near the device), and `?light=rk`, RealityKit's own studio, a macOS system resource generated locally
// by tooling/cmf-realitykit-ibl.mjs and never shipped.
export const ENVIRONMENT_URL = "assets/environment/studio.exr";
export type LightKind = "object" | "studio" | "ar" | "realitykit";
const REALITYKIT_ENVIRONMENT_URL = "assets/environment/rk-objectmode.hdr";
let objectStudio: Promise<ObjectStudio> | null = null;
/** The object studio's file, fetched once for every renderer (the live one and the stills'). */
function loadedObjectStudio(): Promise<ObjectStudio> {
  objectStudio ??= loadObjectStudio(new URL("assets/environment/object-studio.bin", document.baseURI).href);
  objectStudio.catch(() => {
    objectStudio = null;
  });
  return objectStudio;
}
installRealityKitToneMapping();
const devParams = new URLSearchParams(globalThis.location?.search ?? "");
if (devParams.get("light") === "rk") installRealityKitSpecularFilter();

export function lightKindFor(spec: ModelSpec): LightKind {
  if (spec.id === "macbook-neo") return "ar";
  const asked = devParams.get("light");
  return asked === "rk" ? "realitykit" : asked === "studio" ? "studio" : "object";
}

const reducedMotion = (): boolean => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

async function buildEnvironment(renderer: WebGLRenderer, kind: LightKind): Promise<Texture> {
  const generator = new PMREMGenerator(renderer);
  generator.compileEquirectangularShader();
  try {
    if (kind === "object") return generator.fromEquirectangular((await loadedObjectStudio()).equirect).texture;
    if (kind === "realitykit") {
      const texture = await new HDRLoader().loadAsync(REALITYKIT_ENVIRONMENT_URL);
      const target = generator.fromEquirectangular(texture);
      texture.dispose();
      return target.texture;
    }
    if (kind === "ar") {
      const texture = await new EXRLoader().loadAsync(ENVIRONMENT_URL);
      const target = generator.fromEquirectangular(texture);
      texture.dispose();
      return target.texture;
    }
    const scene = studioLightScene();
    const target = generator.fromScene(scene, 0.035);
    disposeLightScene(scene);
    return target.texture;
  } catch {
    return generator.fromScene(new RoomEnvironment(), 0.04).texture;
  } finally {
    generator.dispose();
  }
}

function parseUsdz(buffer: ArrayBuffer): Promise<Group> {
  // The returned group is only geometry; the callback waits for textures.
  // Preparing materials earlier misses the screen's emissive map.
  return new Promise((resolve, reject) => {
    new USDLoader().parse(buffer, "", resolve, reject);
  });
}

/** What the studio shows: a model id, its pose, and the fold for the hinged device. */
export interface LoadRequest {
  readonly spec: ModelSpec;
  readonly pose: string;
  readonly fold: number;
  readonly parts: PartColors;
}

export class Studio {
  readonly #renderer: WebGLRenderer;
  readonly #scene = new Scene();
  // The depth range is the scene's own: the camera stands about a metre out and nothing is farther than a few
  // metres. A 0.001..1000 range puts the clear case's printed MagSafe layers, 0.1 mm apart, in one depth bin, and
  // they fight in stripes.
  readonly #camera = new OrthographicCamera(-1, 1, 1, -1, 0.01, 10);
  readonly #controls: OrbitControls;
  readonly #canvas: HTMLCanvasElement;
  readonly #viewport: HTMLElement;
  readonly #resizeObserver: ResizeObserver;
  readonly #isHidden: () => boolean;
  /** Every device model parented to the scene; an interrupted load can leave more than one. */
  readonly #loaded = new Set<Object3D>();
  #model: Object3D | null = null;
  #modelId = "";
  #poseId = "";
  #framedModelId = "";
  #bounds: Box3 | null = null;
  /** The union of the hinge's sampled poses, for the MacBook's motion view. */
  #motionBounds: Box3 | null = null;
  #viewHalfHeight = 1;
  #viewIsCustom = false;
  #pendingViewFrame: { view: CameraView; bounds: "model" | "motion" } | null = null;
  #cameraFrame = 0;
  #onOrbit: () => void = () => {};
  readonly #environments = new Map<LightKind, Promise<Texture>>();
  #lightKind: LightKind = "object";
  /** The lamp near the device (phones only), placed from the camera each frame. */
  #nearLight: PointLight | null = null;
  /** The Store photos' studio, for accessories only; the device keeps the scene's light. */
  #accessoryEnv: Texture | null = null;
  readonly #nearLevels: NearLightLevels = NEAR_LIGHT;
  readonly #nearCentre = new Vector3();
  #nearHeight = 0;
  readonly #lightTurn = new Quaternion();
  readonly #accessoryTurn = new Quaternion();
  /** Accessories over the device by slot (a case, a wallet), kept beside it rather than inside it. */
  readonly #accessories = new Map<AccessorySlot, Group>();
  readonly #accessoryTokens = new Map<AccessorySlot, number>();
  /** Apple's colour recipe of the shown device, when it has one. */
  #recipe: RecipeColours | null = null;

  private constructor(canvas: HTMLCanvasElement, viewport: HTMLElement, isHidden: () => boolean) {
    this.#canvas = canvas;
    this.#viewport = viewport;
    this.#isHidden = isHidden;
    this.#renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
    this.#renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.#renderer.outputColorSpace = SRGBColorSpace;
    // The reference is Apple's Store photography. Neutral (Khronos PBR Neutral)
    // keeps a finish's hue and saturation where ACES shifted them: against the
    // Store photos, ACES rendered the woven case 24.8 apart, Neutral 16.1
    // (mean 8-bit, 2026-11-27).
    this.#renderer.toneMapping = NeutralToneMapping;
    this.#renderer.toneMappingExposure = 1;
    this.#renderer.setClearColor(0x000000, 0);

    this.#controls = new OrbitControls(this.#camera, canvas);
    this.#controls.enableDamping = true;
    this.#controls.dampingFactor = 0.09;
    this.#controls.screenSpacePanning = true;
    this.#controls.zoomToCursor = true;
    this.#controls.minZoom = 0.35;
    this.#controls.maxZoom = 8;
    this.#controls.listenToKeyEvents(canvas);
    this.#controls.addEventListener("start", () => {
      window.cancelAnimationFrame(this.#cameraFrame);
      this.#viewIsCustom = true;
      this.#onOrbit();
    });
    this.#controls.addEventListener("change", () => this.render());
    this.#resizeObserver = new ResizeObserver(() => this.resize());
    this.#resizeObserver.observe(viewport);
  }

  static async create(canvas: HTMLCanvasElement, viewport: HTMLElement, isHidden: () => boolean): Promise<Studio> {
    const studio = new Studio(canvas, viewport, isHidden);
    studio.#scene.environment = await studio.#environment("object");
    studio.resize();
    studio.start();
    return studio;
  }

  #environment(kind: LightKind): Promise<Texture> {
    let pending = this.#environments.get(kind);
    if (!pending) {
      pending = buildEnvironment(this.#renderer, kind);
      this.#environments.set(kind, pending);
    }
    return pending;
  }

  /** Puts the device's light on: environment and the tone curve it was calibrated with. */
  async #useLight(kind: LightKind): Promise<void> {
    this.#scene.environment = await this.#environment(kind);
    this.#lightKind = kind;
    // RealityKit's shading with the object studio (object-studio.ts); before the device's materials compile.
    useObjectStudioShading(
      kind === "object" ? ((await loadedObjectStudio().catch(() => null))?.specular ?? null) : null,
    );
    // The object studio is RealityKit's light, so RealityKit's curve; the Store-photo studio was matched under
    // Neutral (it keeps a finish's hue; ACES shifted it); the AR scene was matched under ACES.
    this.#renderer.toneMapping =
      kind === "object" || kind === "realitykit"
        ? CustomToneMapping
        : kind === "studio"
          ? NeutralToneMapping
          : ACESFilmicToneMapping;
  }

  /** Called when the reader starts dragging the camera away from a named view. */
  set onOrbit(listener: () => void) {
    this.#onOrbit = listener;
  }

  get modelId(): string {
    return this.#modelId;
  }

  get hasModel(): boolean {
    return Boolean(this.#model && this.#bounds);
  }

  get viewIsCustom(): boolean {
    return this.#viewIsCustom;
  }

  set viewIsCustom(value: boolean) {
    this.#viewIsCustom = value;
  }

  /** True when the loaded model is the device and pose the recipe names. */
  shows(modelId: string, pose: string, hasMotion: boolean): boolean {
    return this.#modelId === modelId && (hasMotion || this.#poseId === pose);
  }

  // The damping loop is a real rAF every frame for as long as the renderer
  // lives, so suspending takes the loop off the renderer, not just the work.
  start(): void {
    this.#renderer.setAnimationLoop(() => {
      if (this.#isHidden()) return;
      if (this.#controls.update()) this.render();
    });
  }

  stop(): void {
    window.cancelAnimationFrame(this.#cameraFrame);
    this.#cameraFrame = 0;
    this.#renderer.setAnimationLoop(null);
  }

  render(): void {
    this.#followCamera();
    this.#renderer.render(this.#scene, this.#camera);
  }

  /** Turns the phones' light with the camera, as AR Quick Look does: the key stays where the viewer sees it. */
  #followCamera(): void {
    if (this.#lightKind === "object" || this.#lightKind === "realitykit") {
      this.#scene.environmentRotation.setFromQuaternion(this.#camera.quaternion);
      this.#aimAccessoryLight();
      return;
    }
    if (this.#lightKind !== "studio") return;
    this.#scene.environmentRotation.setFromQuaternion(lightRotationFor(this.#camera, this.#lightTurn));
    if (this.#nearLight)
      nearLightPosition(this.#nearCentre, this.#nearHeight, this.#camera, this.#nearLevels, this.#nearLight.position);
  }

  /**
   * The photos' studio keeps Apple's key upper-left for the viewer, so it turns with the camera (the old studio's
   * `lightRotationFor`), unlike the object studio's camera-locked environment. Accessories only.
   */
  #aimAccessoryLight(): void {
    if (!this.#accessoryEnv || this.#accessories.size === 0) return;
    const rotation = lightRotationFor(this.#camera, this.#accessoryTurn);
    for (const group of this.#accessories.values()) {
      group.traverse((object) => {
        const list = Array.isArray((object as Mesh).material)
          ? ((object as Mesh).material as Material[])
          : [(object as Mesh).material as Material];
        for (const material of list) {
          if (material instanceof MeshPhysicalMaterial || material instanceof MeshStandardMaterial) {
            material.envMapRotation.setFromQuaternion(rotation);
          }
        }
      });
    }
  }

  // A window that is collapsed or not laid out measures zero, and the aspect
  // computed from it frames the device at a few percent of the pane.
  #measurable(): boolean {
    const rect = this.#viewport.getBoundingClientRect();
    return rect.width >= 2 && rect.height >= 2;
  }

  #aspect(): number {
    const rect = this.#viewport.getBoundingClientRect();
    return Math.max(rect.width, 1) / Math.max(rect.height, 1);
  }

  resize(): void {
    const rect = this.#viewport.getBoundingClientRect();
    this.#renderer.setSize(Math.max(1, Math.round(rect.width)), Math.max(1, Math.round(rect.height)), false);
    this.#updateFrustum(this.#viewHalfHeight);
    // A frame deferred while the pane had no size is owed one now.
    if (this.#pendingViewFrame && this.#measurable()) {
      const pending = this.#pendingViewFrame;
      this.#pendingViewFrame = null;
      this.#frame(pending.view, pending.bounds, false);
      return;
    }
    this.render();
  }

  #updateFrustum(halfHeight: number): void {
    const aspect = this.#aspect();
    this.#viewHalfHeight = Math.max(halfHeight || this.#viewHalfHeight, 0.001);
    this.#camera.left = -this.#viewHalfHeight * aspect;
    this.#camera.right = this.#viewHalfHeight * aspect;
    this.#camera.top = this.#viewHalfHeight;
    this.#camera.bottom = -this.#viewHalfHeight;
    this.#camera.updateProjectionMatrix();
  }

  /**
   * Loads a device. Answers false when `isCurrent` says a newer request
   * superseded this one, so the caller drops it.
   */
  async load(buffer: ArrayBuffer, request: LoadRequest, isCurrent: () => boolean): Promise<boolean> {
    const next = await parseUsdz(buffer);
    // A device whose own art faces the other way is turned before the bounds
    // are taken, so framing, orbiting and every named view agree.
    if (request.spec.spin) next.rotation.y += request.spec.spin;
    next.updateMatrixWorld(true);
    const bounds = new Box3().setFromObject(next);
    if (bounds.isEmpty()) {
      disposeModel(next);
      throw new Error("empty");
    }
    if (!isCurrent()) {
      disposeModel(next);
      return false;
    }
    const neo = request.spec.id === "macbook-neo";
    // The environment is aimed by rotation only: Neo is authored Y-up, and
    // turning the studio with it keeps the softbox over the lid. The phones'
    // near lamps are placed from the device's own bounds (studio-light.ts).
    const lightKind = lightKindFor(request.spec);
    await this.#useLight(lightKind);
    // Accessories are judged against Apple's Store photos, whose light is the studio scene, not the object studio.
    this.#accessoryEnv =
      lightKind === "studio" || lightKind === "ar" ? null : await this.#environment("studio").catch(() => null);
    if (!isCurrent()) {
      disposeModel(next);
      return false;
    }
    this.#scene.environmentIntensity = 1;
    this.#scene.environmentRotation.set(0, neo ? Math.PI / 2 : 0, 0);
    if (this.#nearLight) this.#scene.remove(this.#nearLight);
    this.#nearLight = null;
    if (this.#lightKind === "studio" && this.#nearLevels.intensity > 0) {
      const size = bounds.getSize(new Vector3());
      bounds.getCenter(this.#nearCentre);
      this.#nearHeight = Math.max(size.x, size.y, size.z);
      this.#nearLight = new PointLight(0xffffff, this.#nearLevels.intensity * this.#nearHeight ** 2, 0, 2);
      this.#scene.add(this.#nearLight);
    }
    this.#renderer.toneMappingExposure = 1;
    const recipe = request.spec.colorRecipe
      ? await loadColorRecipe(new URL(request.spec.colorRecipe.asset, document.baseURI).href, buffer)
      : null;
    if (!isCurrent()) {
      disposeModel(next);
      return false;
    }
    await decodeModelTextures(next);
    if (!isCurrent()) {
      disposeModel(next);
      return false;
    }
    prepareLiveMaterials(next, bounds, request.spec, request.parts, new Set(recipe?.byMesh.keys() ?? []));
    this.#recipe = recipe;
    this.#dropAccessories();
    this.#scene.add(next);
    this.#loaded.add(next);
    const hadModel = Boolean(this.#model);
    this.#model = next;
    this.#modelId = request.spec.id;
    this.#poseId = request.pose;
    this.#bounds = bounds;
    this.#motionBounds = null;
    if (request.spec.motion === "neo") {
      const all = new Box3();
      for (const value of [0, 0.5, 1]) {
        applyNeoHinge(next, value);
        all.union(new Box3().setFromObject(next));
      }
      this.#motionBounds = all;
      applyNeoHinge(next, request.fold);
      this.#bounds = new Box3().setFromObject(next);
    }
    applyFinishes(next, request.spec, request.parts);
    if (recipe) applyColorRecipe(next, request.spec, request.parts, recipe, () => this.render());
    // Remove every model that is not the one just committed: an interrupted
    // load can finish its parse and add its own model to the scene.
    for (const loaded of this.#loaded) {
      if (loaded === next) continue;
      this.#loaded.delete(loaded);
      this.#scene.remove(loaded);
      disposeModel(loaded);
    }
    this.#canvas.hidden = false;
    this.start();
    return !hadModel || this.#framedModelId !== this.#modelId;
  }

  /**
   * Puts an accessory over the shown device in a finish, or takes the slot's
   * one off (null). `lift` moves it away from the device's back (metres): a
   * wallet rides on the case under it. Answers false when a newer call for the
   * same slot overtook this one.
   */
  async setAccessory(
    slot: AccessorySlot,
    spec: AccessorySpec | null,
    finish: AccessoryFinish | null,
    lift = 0,
  ): Promise<boolean> {
    const token = (this.#accessoryTokens.get(slot) ?? 0) + 1;
    this.#accessoryTokens.set(slot, token);
    const model = this.#model;
    const current = (): boolean => token === this.#accessoryTokens.get(slot) && model === this.#model;
    if (!spec || !finish || !model) {
      this.#dropAccessory(slot);
      this.render();
      return true;
    }
    let group = this.#accessories.get(slot);
    if (!group || group.userData.cmfAccessory !== spec.id) {
      const next = await loadAccessory(spec, document.baseURI);
      if (!current()) {
        disposeAccessory(next);
        return false;
      }
      this.#dropAccessory(slot);
      group = next;
    }
    if (group.userData.cmfAccessoryFinish !== finish.id) {
      await applyAccessoryFinish(group, spec, finish, document.baseURI);
      if (!current()) return false;
    }
    // The photos' studio is dimmer than the object studio at the same intensity; 1.7 met the photos' body levels
    // (judge.py b1-b4: 5.8-7.0 vs 18-25 at 1.0).
    useAccessoryLight(group, this.#accessoryEnv, 1.7, spec.photoKeys === true);
    // The accessory is authored in metres in the device's own frame. Follow the
    // device's placement and turn, but not its scale: the USD loader carries
    // the asset's centimetres there, which would shrink the case a hundredfold.
    // The device's back faces its -z.
    group.position.copy(model.position);
    group.quaternion.copy(model.quaternion);
    group.scale.setScalar(1);
    group.translateZ(-lift);
    group.userData.cmfAccessoryLift = lift;
    if (group !== this.#accessories.get(slot)) {
      this.#accessories.set(slot, group);
      this.#scene.add(group);
    }
    this.render();
    return true;
  }

  /**
   * The accessories on the device as a USDZ (three's USDZExporter), placed in
   * the device's own frame and units: one Xform, ACCESSORY_PRIM, whose children
   * are the case and the wallet as the studio shows them. Null when nothing is
   * worn. mergeAccessoryUsdz then moves it into the device's package.
   */
  async accessoriesUsdz(): Promise<{ bytes: Uint8Array; doubleSided: Set<string> } | null> {
    const model = this.#model;
    if (!model || this.#accessories.size === 0) return null;
    const { USDZExporter } = await import("three/addons/exporters/USDZExporter.js");
    model.updateMatrixWorld(true);
    const fromWorld = model.matrixWorld.clone().invert();
    const holder = new Object3D();
    holder.name = ACCESSORY_PRIM;
    for (const [slot, group] of this.#accessories) {
      group.updateMatrixWorld(true);
      // A stand-in that shares the group's children without taking them out of the scene: the exporter only
      // reads each object's local matrix and its children.
      const proxy = new Object3D();
      proxy.name = slot === "case" ? "Case" : "Wallet";
      proxy.matrixAutoUpdate = false;
      proxy.matrix.multiplyMatrices(fromWorld, group.matrixWorld);
      proxy.matrix.decompose(proxy.position, proxy.quaternion, proxy.scale);
      proxy.children = group.children;
      holder.children.push(proxy);
    }
    // The exporter names each geometry layer by the geometry's id and has no way to say a surface is two-sided.
    const doubleSided = new Set<string>();
    holder.traverse((object) => {
      const mesh = object as Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material) || mesh.material.side !== DoubleSide) return;
      doubleSided.add(`geometries/Geometry_${mesh.geometry.id}.usda`);
    });
    const bytes = await new USDZExporter().parseAsync(holder, {
      includeAnchoringProperties: false,
      quickLookCompatible: true,
      maxTextureSize: 2048,
    });
    return { bytes, doubleSided };
  }

  /** What a slot shows: "<accessory>/<finish>@<lift>", or "" when empty. */
  accessoryKey(slot: AccessorySlot): string {
    const group = this.#accessories.get(slot);
    return group
      ? `${group.userData.cmfAccessory}/${group.userData.cmfAccessoryFinish}@${group.userData.cmfAccessoryLift ?? 0}`
      : "";
  }

  #dropAccessory(slot: AccessorySlot): void {
    const group = this.#accessories.get(slot);
    if (!group) return;
    this.#scene.remove(group);
    disposeAccessory(group);
    this.#accessories.delete(slot);
  }

  #dropAccessories(): void {
    for (const slot of [...this.#accessories.keys()]) {
      this.#accessoryTokens.set(slot, (this.#accessoryTokens.get(slot) ?? 0) + 1);
      this.#dropAccessory(slot);
    }
  }

  /** Marks the loaded device as framed (the caller just framed it). */
  markFramed(): void {
    this.#framedModelId = this.#modelId;
  }

  /** Paints finishes on the loaded model; 0 when it is not the requested device. */
  paint(spec: ModelSpec, pose: string, parts: PartColors): number {
    if (!this.#model || !this.shows(spec.id, pose, Boolean(spec.motion))) return 0;
    const changed =
      applyFinishes(this.#model, spec, parts) +
      (this.#recipe ? applyColorRecipe(this.#model, spec, parts, this.#recipe, () => this.render()) : 0);
    if (changed) this.render();
    return changed;
  }

  /** Moves the MacBook's lid. */
  setNeoFold(spec: ModelSpec, fold: number): void {
    if (!this.#model || this.#modelId !== spec.id) return;
    applyNeoHinge(this.#model, fold);
    this.#bounds = new Box3().setFromObject(this.#model);
    this.render();
  }

  /** Points the camera at a named view; animated unless asked not to or the reader prefers less motion. */
  frame(view: CameraView, animate: boolean): void {
    this.#frame(view, view.name === "motion" ? "motion" : "model", animate);
  }

  #frame(view: CameraView, which: "model" | "motion", animate: boolean): void {
    const bounds = which === "motion" && this.#motionBounds ? this.#motionBounds : this.#bounds;
    if (!this.#model || !bounds) return;
    // Framing against a zero-sized pane bakes a 1/height aspect into the
    // camera. Owe the frame instead; resize pays it once the pane has a size.
    if (!this.#measurable()) {
      this.#pendingViewFrame = { view, bounds: which };
      return;
    }
    this.#animateTo(cameraPoseForView(bounds, view, this.#aspect()), animate && !reducedMotion());
  }

  /** Settles any frame a hidden pane deferred. */
  settleDeferredFrame(): void {
    if (this.#pendingViewFrame) this.resize();
  }

  #animateTo(pose: CameraPose, animate: boolean): void {
    window.cancelAnimationFrame(this.#cameraFrame);
    const startPosition = this.#camera.position.clone();
    const startTarget = this.#controls.target.clone();
    const startUp = this.#camera.up.clone();
    const startHalfHeight = this.#viewHalfHeight;
    const startZoom = this.#camera.zoom;
    const startedAt = performance.now();
    const duration = animate ? 360 : 0;
    const step = (now: number): void => {
      const progress = duration ? Math.min((now - startedAt) / duration, 1) : 1;
      const eased = 1 - (1 - progress) ** 3;
      this.#camera.position.lerpVectors(startPosition, pose.position, eased);
      this.#controls.target.lerpVectors(startTarget, pose.target, eased);
      this.#camera.up.lerpVectors(startUp, pose.up, eased).normalize();
      this.#camera.zoom = startZoom + (1 - startZoom) * eased;
      this.#updateFrustum(startHalfHeight + (pose.halfHeight - startHalfHeight) * eased);
      this.#camera.lookAt(this.#controls.target);
      this.#camera.updateMatrixWorld();
      this.#controls.update();
      this.render();
      if (progress < 1) this.#cameraFrame = window.requestAnimationFrame(step);
    };
    // An unanimated move is a placement: it must not wait for a frame
    // callback, which never fires in a background tab. A device loaded there
    // was left at the origin, inside the enclosure.
    if (!duration) step(startedAt);
    else this.#cameraFrame = window.requestAnimationFrame(step);
  }

  /**
   * Renders each view as a PNG data URL through a second renderer with its own
   * environment (a PMREM target cannot be shared between GL contexts), then
   * puts the camera back. Everything between lending and returning the
   * environment runs in one task, so the live preview never shows the swap.
   */
  async stills(views: readonly CameraView[]): Promise<[string, string][]> {
    if (!this.#bounds) return [];
    const bounds = this.#bounds;
    const rect = this.#viewport.getBoundingClientRect();
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(rect.width * 2));
    canvas.height = Math.max(1, Math.round(rect.height * 2));
    const offscreen = new WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    try {
      offscreen.setPixelRatio(1);
      offscreen.outputColorSpace = SRGBColorSpace;
      offscreen.toneMapping = this.#renderer.toneMapping;
      offscreen.toneMappingExposure = this.#renderer.toneMappingExposure;
      offscreen.setClearColor(0x000000, 0);
      offscreen.setSize(canvas.width, canvas.height, false);
      const environment = await buildEnvironment(offscreen, this.#lightKind);
      // The case and the wallet carry their own environment (the Store photos' studio) on their
      // materials: it belongs to the live renderer's context too, so they get this renderer's own.
      const accessoryEnvironment = this.#accessoryEnv ? await buildEnvironment(offscreen, "studio") : null;
      const lent = this.#lendAccessoryEnvironment(accessoryEnvironment);
      const previous = this.#scene.environment;
      this.#scene.environment = environment;
      try {
        return views.map((view) => {
          this.#snap(cameraPoseForView(bounds, view, this.#aspect()));
          this.#followCamera();
          offscreen.render(this.#scene, this.#camera);
          return [view.name, canvas.toDataURL("image/png")];
        });
      } finally {
        this.#scene.environment = previous;
        for (const [material, envMap] of lent) material.envMap = envMap;
        environment.dispose();
        accessoryEnvironment?.dispose();
      }
    } finally {
      offscreen.dispose();
    }
  }

  /** Swaps the accessories' own environment for `env`; answers what each material had, to put back. */
  #lendAccessoryEnvironment(env: Texture | null): Map<MeshStandardMaterial, Texture | null> {
    const lent = new Map<MeshStandardMaterial, Texture | null>();
    if (!env || !this.#accessoryEnv) return lent;
    for (const group of this.#accessories.values()) {
      group.traverse((object) => {
        const material = (object as Mesh).material;
        for (const each of Array.isArray(material) ? material : [material]) {
          if (each instanceof MeshStandardMaterial && each.envMap === this.#accessoryEnv) {
            lent.set(each, each.envMap);
            each.envMap = env;
          }
        }
      });
    }
    return lent;
  }

  #snap(pose: CameraPose): void {
    this.#camera.position.copy(pose.position);
    this.#controls.target.copy(pose.target);
    this.#camera.up.copy(pose.up).normalize();
    this.#camera.zoom = 1;
    this.#updateFrustum(pose.halfHeight);
    this.#camera.lookAt(this.#controls.target);
    this.#camera.updateMatrixWorld();
    this.#controls.update();
    this.render();
  }

  /** Empties the scene, for a device the studio does not render (the Duo). */
  clear(): void {
    this.#dropAccessories();
    this.#recipe = null;
    for (const loaded of this.#loaded) {
      this.#scene.remove(loaded);
      disposeModel(loaded);
    }
    this.#loaded.clear();
    this.#model = null;
    this.#modelId = "";
    this.#framedModelId = "";
  }

  dispose(): void {
    this.stop();
    this.#resizeObserver.disconnect();
    this.#controls.dispose();
    this.clear();
    this.#renderer.dispose();
  }

  /** The camera position, for tests and diagnostics. */
  get cameraPosition(): Vector3 {
    return this.#camera.position.clone();
  }
}
