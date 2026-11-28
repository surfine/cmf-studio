// Accessories over the device: one shared geometry per accessory (a GLB), its
// finishes applied as looks on its named materials. Kept out of the device's
// own hierarchy so the device's part painting never reaches an accessory material.

import {
  Box3,
  type BufferAttribute,
  type BufferGeometry,
  CustomBlending,
  type Group,
  type Material,
  type Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  type Object3D,
  OneFactor,
  OneMinusSrcAlphaFactor,
  RepeatWrapping,
  SRGBColorSpace,
  type Texture,
  TextureLoader,
  Vector3,
} from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { AccessoryFinish, AccessoryLook, AccessoryLooks, AccessorySpec } from "../model/catalog.ts";

function isMesh(object: Object3D): object is Mesh {
  return (object as Partial<Mesh>).isMesh === true;
}

function isStandard(material: Material): material is MeshStandardMaterial {
  return "map" in material && "color" in material && "roughness" in material;
}

/** A finish's look for a material: the accessory's shared physics under the finish's own fields. */
export function lookFor(spec: AccessorySpec, finish: AccessoryFinish, name: string): AccessoryLook | undefined {
  const shared = spec.looks?.[name];
  const own = finish.looks[name];
  return shared || own ? { ...shared, ...own } : undefined;
}

/** Every material name a finish touches, shared looks included. */
export function lookNames(spec: AccessorySpec, finish: AccessoryFinish): string[] {
  return [...new Set([...Object.keys(spec.looks ?? {}), ...Object.keys(finish.looks)])];
}

function needsPhysical(look: AccessoryLook): boolean {
  return look.specularIntensity !== undefined;
}

const geometryCache = new Map<string, Promise<Group>>();
const textureCache = new Map<string, Promise<Texture>>();

function loadTexture(url: string): Promise<Texture> {
  let pending = textureCache.get(url);
  if (!pending) {
    pending = new TextureLoader().loadAsync(url).then((texture) => {
      // glTF convention: no vertical flip, sRGB colour, tiled.
      texture.flipY = false;
      texture.colorSpace = SRGBColorSpace;
      texture.wrapS = RepeatWrapping;
      texture.wrapT = RepeatWrapping;
      texture.anisotropy = 8;
      return texture;
    });
    textureCache.set(url, pending);
  }
  return pending;
}

/** A fresh copy of the accessory's geometry, with materials of its own. */
export async function loadAccessory(spec: AccessorySpec, base: string): Promise<Group> {
  const url = new URL(spec.folder + spec.model, base).href;
  let pending = geometryCache.get(url);
  if (!pending) {
    // Geometry is meshopt-compressed; its decoder is a plain module, bundled here, nothing to host.
    pending = new GLTFLoader()
      .setMeshoptDecoder(MeshoptDecoder)
      .loadAsync(url)
      .then((gltf) => gltf.scene);
    geometryCache.set(url, pending);
  }
  const source = await pending;
  const copy = source.clone(true);
  copy.traverse((object) => {
    if (!isMesh(object)) return;
    object.material = Array.isArray(object.material) ? object.material.map((m) => m.clone()) : object.material.clone();
  });
  copy.userData.cmfAccessory = spec.id;
  return copy;
}

/** The same material as a physical one (its specular strength lives there), keeping what it had. */
function asPhysical(material: MeshStandardMaterial): MeshPhysicalMaterial {
  if ((material as MeshPhysicalMaterial).isMeshPhysicalMaterial) return material as MeshPhysicalMaterial;
  const physical = new MeshPhysicalMaterial();
  // MeshPhysicalMaterial.copy reads physical-only fields the source lacks: copy as the standard material it is.
  MeshStandardMaterial.prototype.copy.call(physical, material);
  // That copy also resets the shader defines to STANDARD alone, which compiles every physical term (specular
  // strength included) out of the shader: the clear case reflected at full strength (2026-11-27).
  physical.defines = { STANDARD: "", PHYSICAL: "" };
  material.dispose();
  return physical;
}

function applyLook(material: MeshPhysicalMaterial | MeshStandardMaterial, look: AccessoryLook, image?: Texture): void {
  if (look.color !== undefined) material.color.set(look.color);
  if (image) {
    // Keep the exported UV transform (tile scale and offset) on the swapped image.
    const next = image.clone();
    if (material.map) {
      next.repeat.copy(material.map.repeat);
      next.offset.copy(material.map.offset);
      next.channel = material.map.channel;
    }
    next.needsUpdate = true;
    material.map = next;
  }
  if (look.gain) {
    // Fitted in linear space against the finish's Store photo; above 1 is a correction for the studio's light.
    material.color.setRGB(
      material.color.r * look.gain[0],
      material.color.g * look.gain[1],
      material.color.b * look.gain[2],
    );
  }
  if (look.roughness !== undefined) material.roughness = look.roughness;
  if (look.specularIntensity !== undefined && (material as MeshPhysicalMaterial).isMeshPhysicalMaterial) {
    (material as MeshPhysicalMaterial).specularIntensity = look.specularIntensity;
  }
  if (look.opacity !== undefined) {
    material.opacity = look.opacity;
    material.transparent = look.opacity < 1;
    material.depthWrite = look.opacity >= 1;
  }
  if (look.reflectionOnly) {
    // dst x (1 - opacity) + reflection: what is behind loses only the surface's share (opacity), and the
    // reflection is added whole (a normal blend scales it with alpha too). Alpha keeps the same "over" rule, so the
    // case's rim past the device stays see-through on the page.
    material.color.set(0x000000);
    material.transparent = true;
    material.premultipliedAlpha = false;
    material.blending = CustomBlending;
    material.blendSrc = OneFactor;
    material.blendDst = OneMinusSrcAlphaFactor;
    material.blendSrcAlpha = OneFactor;
    material.blendDstAlpha = OneMinusSrcAlphaFactor;
    material.depthWrite = false;
  }
  material.needsUpdate = true;
}

/** Puts a finish on a loaded accessory: each named material takes its look. */
export async function applyAccessoryFinish(
  group: Object3D,
  spec: AccessorySpec,
  finish: AccessoryFinish,
  base: string,
): Promise<void> {
  const folder = new URL(spec.folder, base).href;
  const looks: Record<string, AccessoryLook> = {};
  for (const name of lookNames(spec, finish)) {
    const look = lookFor(spec, finish, name);
    if (look) looks[name] = look;
  }
  const images = new Map<string, Texture>();
  await Promise.all(
    [...new Set(Object.values(looks).flatMap((look) => (look.map ? [look.map] : [])))].map(async (file) => {
      images.set(file, await loadTexture(folder + file));
    }),
  );
  group.traverse((object) => {
    if (!isMesh(object)) return;
    if (spec.vertexColourStrength !== undefined) softenVertexColours(object.geometry, spec.vertexColourStrength);
    const list = Array.isArray(object.material) ? object.material : [object.material];
    const next = list.map((material) => {
      const look = isStandard(material) ? (looks as AccessoryLooks)[material.name] : undefined;
      if (!look || !isStandard(material)) return material;
      const target = needsPhysical(look) ? asPhysical(material) : material;
      applyLook(target, look, look.map ? images.get(look.map) : undefined);
      return target;
    });
    object.material = Array.isArray(object.material) ? next : (next[0] as Material);
  });
  group.userData.cmfAccessoryFinish = finish.id;
}

/**
 * Lights an accessory with its own environment: the Store photos' fitted studio, over the device's own light. The
 * material's envMap wins over the scene's, so a case can be lit as the photos were while the phone keeps the
 * RealityKit-calibrated object studio. A null env returns the accessory to the scene's light.
 */
export function useAccessoryLight(group: Object3D, env: Texture | null, intensity = 1, photoKeys = false): void {
  // The near key's falloff is expressed against the case's half-height in view space.
  const half = new Box3().setFromObject(group).getSize(new Vector3()).y / 2 || 1;
  group.traverse((object) => {
    if (!isMesh(object)) return;
    const list = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of list) {
      if (!isStandard(material)) continue;
      material.envMap = env;
      material.envMapIntensity = intensity;
      if (photoKeys) applyPhotoKey(material, half);
      material.needsUpdate = true;
    }
  });
}

/** The Store studio's key, as two grazing terms on the case's own shader: an environment map cannot make the sharp
 * edge highlights Apple's photos show, and a scene light would also light the device. View space, so they stay
 * upper-left for the viewer as the camera turns, like the photos: one grazes the left edge, one the top. */
const PHOTO_KEYS = [
  { direction: [-0.85, 0.3, 0.15] as const, specular: 1.4, roughness: 0.28 },
  { direction: [0.05, 0.95, 0.2] as const, specular: 0.8, roughness: 0.35 },
];

/** The Store studio's key stands near the product, so the woven back darkens toward the bottom (MKD54: 36 % in
 * linear light from the top edge to the bottom). An environment map is infinitely far away and lights a flat back
 * evenly; this smooth view-space falloff restores the gradient. Gated to the fabric: the metal trim and the sapphire
 * keep the environment alone, as the photo's trim does. */
const FABRIC_FALLOFF = 0.33;

function applyPhotoKey(material: MeshStandardMaterial, halfHeight: number): void {
  const keys = PHOTO_KEYS.map((key) => ({ ...key }));
  const falloff = /^TechWoven_/.test(material.name) ? FABRIC_FALLOFF : 0;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uKeyDirections = { value: keys.map((key) => new Vector3(...key.direction)) };
    shader.uniforms.uKeySpeculars = { value: keys.map((key) => key.specular) };
    shader.uniforms.uKeyRoughnesses = { value: keys.map((key) => key.roughness) };
    shader.uniforms.uFabricFalloff = { value: falloff };
    shader.uniforms.uCaseHalf = { value: halfHeight };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vLightY;")
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvLightY = ( modelViewMatrix * vec4( position, 1.0 ) ).y;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nuniform vec3 uKeyDirections[2];\nuniform float uKeySpeculars[2];\nuniform float uKeyRoughnesses[2];\nuniform float uFabricFalloff;\nuniform float uCaseHalf;\nvarying float vLightY;",
      )
      .replace(
        "#include <lights_fragment_begin>",
        `#include <lights_fragment_begin>
for ( int keyIndex = 0; keyIndex < 2; keyIndex ++ ) {
  vec3 keyDir = normalize( uKeyDirections[ keyIndex ] );
  float keyNdl = saturate( dot( geometryNormal, keyDir ) );
  if ( keyNdl > 0.0 ) {
    vec3 keyHalf = normalize( keyDir + geometryViewDir );
    float keyNdH = saturate( dot( geometryNormal, keyHalf ) );
    float keyRough = clamp( uKeyRoughnesses[ keyIndex ], 0.03, 1.0 );
    float keyA = keyRough * keyRough;
    float keyA2 = keyA * keyA;
    float keyD = keyA2 / ( 3.14159265 * pow( keyNdH * keyNdH * ( keyA2 - 1.0 ) + 1.0, 2.0 ) );
    float keyF = 0.04 + 0.96 * pow( 1.0 - saturate( dot( keyHalf, geometryViewDir ) ), 5.0 );
    reflectedLight.directSpecular += uKeySpeculars[ keyIndex ] * keyD * keyF * keyNdl;
  }
}`,
      )
      .replace(
        "#include <lights_fragment_end>",
        `#include <lights_fragment_end>
float fabricFalloff = 1.0 + uFabricFalloff * clamp( vLightY / max( uCaseHalf, 0.0001 ), -1.0, 1.0 );
reflectedLight.indirectDiffuse *= fabricFalloff;
reflectedLight.indirectSpecular *= fabricFalloff;`,
      );
  };
  material.customProgramCacheKey = () => "accessory-photo-key";
}

/**
 * Keeps a share of an asset's baked vertex shading (COLOR_0): `strength` 1 is the asset as authored, 0 flat. The
 * silicone shell bakes the logo's cast shadow in there, and it read as a wedge beside the logo; the original
 * values are kept so a later strength always starts from the asset, not from the last softening.
 */
export function softenVertexColours(geometry: BufferGeometry, strength: number): void {
  const colour = geometry.getAttribute("color");
  if (!colour) return;
  if (geometry.userData.cmfVertexStrength === strength) return;
  const original =
    (geometry.userData.cmfVertexOriginal as BufferAttribute | undefined) ?? (colour.clone() as BufferAttribute);
  geometry.userData.cmfVertexOriginal = original;
  for (let i = 0; i < colour.count; i += 1) {
    colour.setX(i, 1 - (1 - original.getX(i)) * strength);
    if (colour.itemSize > 1) colour.setY(i, 1 - (1 - original.getY(i)) * strength);
    if (colour.itemSize > 2) colour.setZ(i, 1 - (1 - original.getZ(i)) * strength);
  }
  colour.needsUpdate = true;
  geometry.userData.cmfVertexStrength = strength;
}

/** Frees an accessory copy's materials (geometry and source images are shared and cached). */
export function disposeAccessory(group: Object3D | null | undefined): void {
  group?.traverse((object) => {
    if (!isMesh(object)) return;
    const list = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of list) {
      if (isStandard(material)) material.map?.dispose();
      material.dispose();
    }
  });
}
