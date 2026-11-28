// Finishes on a loaded USD model: which mesh is which part, and painting it.

import {
  AdditiveBlending,
  Box3,
  CanvasTexture,
  type Material,
  Mesh,
  MeshPhysicalMaterial,
  type Object3D,
  SRGBColorSpace,
  type Texture,
  Vector3,
} from "three";
import { MATERIAL_PART_ALIASES, type ModelSpec, type PartColors } from "../model/catalog.ts";
import { finishFor } from "../model/models.ts";

// How much dielectric specular a lit display keeps.
const SCREEN_SPECULAR_INTENSITY = 0.15;
// Clearcoat is a second, independent specular layer: specularIntensity does
// not reach it, so a lit display kept a full-strength varnish that mirrored
// the neutral studio environment as an even grey veil.
const SCREEN_CLEARCOAT = 0.04;

const PART_IN_MATERIAL_NAME =
  /__(frameSide|frame|backGlass|volumeUp|volumeDown|actionOrSim|cameraControl|sideButton|simTray|usbC|screwOrSpeaker|cameraPlate|lid|topCase|bottomCase|keycaps|trackpad)_[^/]+$/;

/** How far a baked colour map's mean channels may spread before it counts as a colourway rather than grain. */
const BAKED_NEUTRAL_SPREAD = 1.15;

/** The mean colour of a texture's image, sampled small; null when the image is not available. */
function bakedMapColour(map: Texture): [number, number, number] | null {
  const image = map.image as CanvasImageSource | undefined;
  if (!image) return null;
  const canvas = document.createElement("canvas");
  canvas.width = 8;
  canvas.height = 8;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  let red = 0;
  let green = 0;
  let blue = 0;
  for (let i = 0; i < data.length; i += 4) {
    red += data[i] ?? 0;
    green += data[i + 1] ?? 0;
    blue += data[i + 2] ?? 0;
  }
  const count = data.length / 4;
  return [red / count, green / count, blue / count];
}

/** The same map in grey, so a neutral texture keeps its shading and brightness and loses its cast. */
function neutralMap(map: Texture): Texture | null {
  const image = map.image as CanvasImageSource | undefined;
  if (!image) return null;
  const canvas = document.createElement("canvas");
  const source = image as { width?: number; height?: number };
  canvas.width = source.width ?? 256;
  canvas.height = source.height ?? 256;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const { data } = pixels;
  for (let i = 0; i < data.length; i += 4) {
    const grey = Math.round(0.2126 * (data[i] ?? 0) + 0.7152 * (data[i + 1] ?? 0) + 0.0722 * (data[i + 2] ?? 0));
    data[i] = grey;
    data[i + 1] = grey;
    data[i + 2] = grey;
  }
  context.putImageData(pixels, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.flipY = map.flipY;
  texture.wrapS = map.wrapS;
  texture.wrapT = map.wrapT;
  texture.repeat.copy(map.repeat);
  texture.offset.copy(map.offset);
  texture.channel = map.channel;
  texture.needsUpdate = true;
  return texture;
}

/** The physical-material fields this module reads; the USD loader makes MeshPhysicalMaterial. */
type StudioMaterial = Material & Partial<MeshPhysicalMaterial>;

/** three marks meshes with `isMesh`; reading the flag off any Object3D is how three itself tests it. */
function isMesh(object: Object3D): object is Mesh {
  // Reading an optional flag; a non-mesh simply lacks it.
  return (object as Partial<Mesh>).isMesh === true;
}

function materialsOf(object: Object3D): StudioMaterial[] {
  if (!isMesh(object)) return [];
  const list = Array.isArray(object.material) ? object.material : [object.material];
  // The loader only produces physical (or standard) materials, which these fields describe.
  return list.filter((entry): entry is StudioMaterial => Boolean(entry));
}

function partInName(material: StudioMaterial | undefined): string {
  const match = String(material?.name || "").match(PART_IN_MATERIAL_NAME);
  return match?.[1] ? (MATERIAL_PART_ALIASES[match[1]] ?? match[1]) : "";
}

/** Trim Apple authors as true black: never a finish surface. */
/** A lens or flash window, not a display or a back: under a tenth of the device. */
function isSmallPart(object: Object3D, globalBounds: Box3): boolean {
  const size = new Box3().setFromObject(object).getSize(new Vector3());
  const device = globalBounds.getSize(new Vector3());
  return Math.max(size.x, size.y, size.z) < 0.1 * Math.max(device.x, device.y, device.z);
}

/** Black, so it adds nothing but its reflection; additive over the glass below. */
function glassCoat(): MeshPhysicalMaterial {
  return new MeshPhysicalMaterial({
    color: 0x000000,
    roughness: 0.02,
    metalness: 0,
    ior: 1.5,
    iridescence: 1,
    iridescenceIOR: 1.38,
    // Without a thickness map three uses the top of the range. Swept against
    // Store photo MKD54's three lenses (mean colour inside each disc): 90 nm at
    // 0.6 strength came 1.8 apart and neutral; no coat 19.1 (half as bright),
    // 140 nm read brown, 110 blue.
    iridescenceThicknessRange: [0, 90],
    specularIntensity: 0.6,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
  });
}

/** Near-mirror, see-through, not a display: a lens cover or a flash window. */
function isClearGlass(material: StudioMaterial): boolean {
  return (
    material.transparent === true &&
    typeof material.transmission === "number" &&
    (material.opacity ?? 1) < 0.5 &&
    (material.roughness ?? 1) <= 0.02 &&
    !material.roughnessMap &&
    !material.emissiveMap
  );
}

function isBlackTrim(material: StudioMaterial): boolean {
  if (!material.color?.getHSL) return false;
  if (material.map || material.emissiveMap) return false;
  const { r, g, b } = material.color;
  return r * 0.299 + g * 0.587 + b * 0.114 < 0.035;
}

/** Which part a mesh is, from where it sits in the device (Y up in three.js). */
function classifyLiveMesh(object: Object3D, globalBounds: Box3): string {
  const bounds = new Box3().setFromObject(object);
  if (bounds.isEmpty()) return "";
  const size = bounds.getSize(new Vector3());
  const center = bounds.getCenter(new Vector3());
  const globalSize = globalBounds.getSize(new Vector3());
  const leftEdge = globalBounds.min.x + globalSize.x * 0.08;
  const rightEdge = globalBounds.max.x - globalSize.x * 0.08;
  const topEdge = globalBounds.max.y - globalSize.y * 0.22;
  const bottomEdge = globalBounds.min.y + globalSize.y * 0.08;
  const nearSide = center.x < leftEdge || center.x > rightEdge;
  const sideControl =
    nearSide &&
    size.x < globalSize.x * 0.08 &&
    size.z < globalSize.z * 0.35 &&
    size.y > globalSize.y * 0.035 &&
    size.y < globalSize.y * 0.18;
  if (sideControl) return "";

  const bottomPart = center.y < bottomEdge && size.z < globalSize.z * 0.35 && size.y < globalSize.y * 0.06;
  if (bottomPart && size.x > globalSize.x * 0.05) return "usbC";

  const backGlass =
    Math.abs(center.x) < globalSize.x * 0.12 &&
    center.z < globalBounds.min.z + globalSize.z * 0.38 &&
    size.x > globalSize.x * 0.72 &&
    size.y > globalSize.y * 0.75;
  if (backGlass) return "backGlass";

  const sideFrame = nearSide && size.y > globalSize.y * 0.45 && size.z > globalSize.z * 0.45;
  if (sideFrame) return "frame";

  const mainFrame =
    Math.abs(center.x) < globalSize.x * 0.12 &&
    size.x > globalSize.x * 0.88 &&
    size.y > globalSize.y * 0.85 &&
    size.z > globalSize.z * 0.18;
  if (mainFrame) return "frame";

  const cameraArea =
    center.y > topEdge &&
    center.x > globalBounds.min.x + globalSize.x * 0.45 &&
    size.x > globalSize.x * 0.12 &&
    size.y > globalSize.y * 0.08;
  return cameraArea ? "cameraPlate" : "";
}

/**
 * Gives every paintable mesh materials of its own, tagged with its part, and
 * corrects what the loaded materials get wrong for a product shot.
 */
export function prepareLiveMaterials(
  model: Object3D,
  globalBounds: Box3,
  spec: ModelSpec,
  parts: PartColors,
  recipeMeshes: ReadonlySet<string> = new Set(),
): void {
  model.traverse((object) => {
    if (!isMesh(object) || !object.material || object.userData.cmfCoatLayer) return;
    const mesh = object;
    const sourceMaterials = materialsOf(mesh);
    for (const material of sourceMaterials) {
      // A device whose baked occlusion atlas does not survive loading keeps
      // its colour/normal/roughness maps but not the AO (see bakedOcclusion).
      // Phones keep it: without it lens rings and camera bumps sat flat on the
      // enclosure with no contact shading (18 Pro against Store photo MKD54).
      if (
        spec.bakedOcclusion === false &&
        material.aoMap &&
        (material.aoMap.channel > 0 || mesh.geometry?.getAttribute("uv1"))
      ) {
        material.aoMap = null;
        material.aoMapIntensity = 0;
      }
      if (material.transparent) material.depthWrite = false;
      // A lit display is emissive over a black dielectric. At grazing angles
      // that dielectric's Fresnel term climbs toward 1 and lays a flat grey
      // veil over the wallpaper. Damp the specular so the screen keeps its
      // picture; a trace is left so it does not read as matte paper.
      if (material.emissiveMap && "specularIntensity" in material)
        material.specularIntensity = SCREEN_SPECULAR_INTENSITY;
      // The MacBook's panel also ships a 0.25 clearcoat, a separate lobe the
      // line above cannot reach. Leave the trace an anti-glare coating has.
      if (material.emissiveMap && typeof material.clearcoat === "number" && material.clearcoat > SCREEN_CLEARCOAT) {
        material.clearcoat = SCREEN_CLEARCOAT;
      }
      // A lit display is a light source showing an already-graded picture;
      // the film curve washed it out. Opt the panel out of tone mapping.
      if (material.emissiveMap) material.toneMapped = false;
      // A display's emissive scale is authored for RealityKit's own tone curve
      // (the 18 Pro's wallpaper: x1.75). Out of tone mapping it clipped the
      // picture to white, so it is capped at 1: the wallpaper as authored.
      if (material.emissiveMap && material.emissive) {
        const peak =
          Math.max(material.emissive.r, material.emissive.g, material.emissive.b) * (material.emissiveIntensity ?? 1);
        if (peak > 1) material.emissiveIntensity = (material.emissiveIntensity ?? 1) / peak;
      }
      material.needsUpdate = true;
    }
    // UsdPreviewSurface opacity on clear glass (the lens covers: roughness
    // 0.001, opacity 0.175, IOR 1.5) leaves the reflection whole; three's alpha
    // blend scales it with the opacity, and every lens read as a flat black
    // disc. A reflection-only layer over the glass gives it back, with the
    // thin-film colour of a lens's anti-reflection coating. Small glass only:
    // over the display's cover it washed the screen out to white.
    if (sourceMaterials.some(isClearGlass) && !mesh.userData.cmfGlassCoat && isSmallPart(mesh, globalBounds)) {
      const coat = new Mesh(mesh.geometry, glassCoat());
      coat.name = `${mesh.name}-coat`;
      coat.userData.cmfCoatLayer = true;
      mesh.userData.cmfGlassCoat = true;
      mesh.add(coat);
    }
    const namedPart = sourceMaterials.map(partInName).find(Boolean) ?? "";
    const partId = namedPart || spec.meshParts?.[mesh.name] || classifyLiveMesh(mesh, globalBounds);
    if (recipeMeshes.has(mesh.name)) {
      // Apple's colour recipe paints this mesh (tooling/cmf-color-recipe.mjs); it needs materials of its own.
      const owned = sourceMaterials.map((material) => {
        const copy = material.clone() as StudioMaterial;
        const part = partId && Object.hasOwn(parts, partId) ? partId : undefined;
        copy.userData = { ...material.userData, cmfRecipe: true, ...(part ? { cmfPart: part } : {}) };
        const relief = spec.surfaceRelief ?? 1;
        if (copy.normalMap && copy.normalScale && relief !== 1) copy.normalScale.multiplyScalar(relief);
        if (copy.transparent) copy.depthWrite = false;
        return copy;
      });
      mesh.material = Array.isArray(mesh.material) ? owned : (owned[0] ?? mesh.material);
      return;
    }
    if (!partId || !Object.hasOwn(parts, partId)) return;
    // The server refuses to recolour black trim (lens glass and rings, bezels,
    // antenna lines). Live recolouring agrees, or the viewport would paint
    // what the export leaves alone.
    if (!namedPart && sourceMaterials.some(isBlackTrim)) return;

    const owned = sourceMaterials.map((material) => {
      // Every material the loader makes is cloneable into its own type.
      const copy = material.clone() as StudioMaterial;
      copy.userData = { ...material.userData, cmfPart: partId };
      // A device's usdz is one colourway, and its finish map bakes that colour: tinting it with another finish
      // multiplies the two (silver over the 17 Pro's orange back glass read brown). The export already paints each
      // part from the finish alone, dropping the map's colour connection; the viewport agrees, and the grain maps
      // (normal, roughness, occlusion) stay. A model with Apple's colour recipe is different: Apple ships a texture
      // per colour there, and its meshes are painted by the recipe before this point.
      if (!spec.colorRecipe && copy.map && !copy.emissiveMap) {
        // A neutral map is the shell's own grain and shading (the Air's frosted white, mean 220/231/237): keep it and
        // tint it with the finish. A coloured map is the served colourway itself (the 17 Pro's orange back glass):
        // multiplying it would turn every other finish muddy, so drop it and paint from the swatch.
        const mean = bakedMapColour(copy.map);
        const spread = mean ? Math.max(...mean) / Math.max(1, Math.min(...mean)) : Number.POSITIVE_INFINITY;
        if (!mean || spread > BAKED_NEUTRAL_SPREAD) copy.map = null;
        else {
          // Keep the neutral map's grain and absolute brightness, drop its cast: a lavender-tinted frosted map would
          // tint a white finish. The finish colour supplies the hue.
          const grey = neutralMap(copy.map);
          if (grey) copy.map = grey;
        }
      }
      if (copy.aoMap && spec.bakedOcclusion === false) {
        copy.aoMap = null;
        copy.aoMapIntensity = 0;
      }
      if (spec.id === "macbook-neo" && ["lid", "topCase", "bottomCase", "trackpad"].includes(partId)) {
        // A satin aluminium response: broad highlights still describe the
        // enclosure, but no chalky diffuse veil over the anodising.
        copy.metalness = Math.max(copy.metalness ?? 0, 0.8);
        copy.roughness = Math.min(copy.roughness ?? 1, 0.32);
      }
      const relief = spec.surfaceRelief ?? 1;
      if (copy.normalMap && copy.normalScale && relief !== 1) copy.normalScale.multiplyScalar(relief);
      if (copy.transparent) copy.depthWrite = false;
      return copy;
    });
    mesh.material = Array.isArray(mesh.material) ? owned : (owned[0] ?? mesh.material);
  });
}

/** Paints the recipe onto a prepared model; answers how many materials changed. */
export function applyFinishes(model: Object3D, spec: ModelSpec, parts: PartColors): number {
  let changed = 0;
  model.traverse((object) => {
    for (const material of materialsOf(object)) {
      const tagged = material.userData?.cmfPart;
      const partId = (typeof tagged === "string" && tagged) || partInName(material);
      if (!partId || !material.color?.set || material.userData?.cmfRecipe) continue;
      material.color.set(finishFor(spec, parts[partId]).hex);
      material.needsUpdate = true;
      changed += 1;
    }
  });
  return changed;
}

function isTexture(value: unknown): value is Texture {
  // Reading an optional flag on an object already checked to be one.
  return typeof value === "object" && value !== null && (value as Partial<Texture>).isTexture === true;
}

/**
 * Waits for every texture image the model carries to decode, so a paint decision (a baked map's hue) is made on
 * real pixels: the loader can resolve while its images are still empty.
 */
export async function decodeModelTextures(model: Object3D): Promise<void> {
  const pending: Promise<void>[] = [];
  model.traverse((object) => {
    for (const material of materialsOf(object)) {
      for (const value of Object.values(material) as unknown[]) {
        if (!isTexture(value)) continue;
        const image = value.image as (HTMLImageElement & { decode?: () => Promise<void> }) | undefined;
        if (image && typeof image.decode === "function" && !image.complete) {
          pending.push(
            image.decode().catch(() => {
              /* A texture that will not decode keeps the served map; nothing else to do. */
            }),
          );
        }
      }
    }
  });
  await Promise.all(pending);
}

/** Frees a model's geometry, materials and textures. */
export function disposeModel(model: Object3D | null | undefined): void {
  model?.traverse((object) => {
    if (isMesh(object)) object.geometry?.dispose();
    for (const material of materialsOf(object)) {
      // Any property may be a texture; each is narrowed by isTexture before use.
      for (const value of Object.values(material) as unknown[]) {
        if (isTexture(value)) value.dispose();
      }
      material.dispose();
    }
  });
}
