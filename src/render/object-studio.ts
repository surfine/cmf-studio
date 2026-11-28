// The phones' light: CMF Studio's object studio (tooling/cmf-studio-light.mjs), rebuilt to the light positions and
// levels of RealityKit's object-mode studio, sampled the way RealityKit samples its own.
//
// RealityKit reads specular light from a prefiltered chain at lod = roughness * 7 (CoreRE fsRealityPbr,
// prefilterSpecularEnvMapLookup). three's PMREM filters level by level and loses the GGX lobe's long tail; next to
// the studio's black backdrop that left surfaces facing the camera far too dark (a rough metal sphere's centre 41
// where RealityKit shows 101; 82 with this chain). So the specular term reads the exact chain from the file, and the
// diffuse term keeps three's PMREM of level 0, which already matched.

import {
  ClampToEdgeWrapping,
  DataTexture,
  DataUtils,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  RedFormat,
  RepeatWrapping,
  RGBAFormat,
  ShaderChunk,
  ShaderLib,
  type Texture,
} from "three";

export const OBJECT_STUDIO_URL = "assets/environment/object-studio.bin";
/** Levels in the file, 512 x 256 halving to 1 x 1; level k is GGX at roughness min(1, k / 7). */
export const OBJECT_STUDIO_LEVELS = 10;
const ROUGHNESS_LEVELS = 7;

export interface ObjectStudio {
  /** Level 0 as RGBA, for three's PMREM (the diffuse term). */
  readonly equirect: DataTexture;
  /** The whole chain as one mipmapped grey texture (the specular term). */
  readonly specular: DataTexture;
}

function levelSize(level: number): [number, number] {
  return [Math.max(1, 512 >> level), Math.max(1, 256 >> level)];
}

export function parseObjectStudio(buffer: ArrayBuffer): ObjectStudio {
  const halves = new Uint16Array(buffer);
  const mipmaps: { data: Uint16Array; width: number; height: number }[] = [];
  let at = 0;
  for (let level = 0; level < OBJECT_STUDIO_LEVELS; level += 1) {
    const [width, height] = levelSize(level);
    mipmaps.push({ data: halves.slice(at, at + width * height), width, height });
    at += width * height;
  }
  if (at !== halves.length) throw new Error(`object studio: ${halves.length} texels, expected ${at}`);
  const [width, height] = levelSize(0);
  const base = mipmaps[0]?.data ?? new Uint16Array();
  const specular = new DataTexture(base, width, height, RedFormat, HalfFloatType);
  specular.mipmaps = mipmaps;
  specular.generateMipmaps = false;
  specular.minFilter = LinearMipmapLinearFilter;
  specular.magFilter = LinearFilter;
  specular.wrapS = RepeatWrapping;
  specular.wrapT = ClampToEdgeWrapping;
  specular.needsUpdate = true;
  const rgba = new Uint16Array(width * height * 4);
  const one = DataUtils.toHalfFloat(1);
  for (let i = 0; i < width * height; i += 1) {
    const value = base[i] ?? 0;
    rgba.set([value, value, value, one], i * 4);
  }
  const equirect = new DataTexture(rgba, width, height, RGBAFormat, HalfFloatType);
  equirect.magFilter = LinearFilter;
  equirect.minFilter = LinearFilter;
  equirect.needsUpdate = true;
  return { equirect, specular };
}

export async function loadObjectStudio(url: string = OBJECT_STUDIO_URL): Promise<ObjectStudio> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`object studio ${url}: ${response.status}`);
  return parseObjectStudio(await response.arrayBuffer());
}

const MARKER = "/* cmf object studio */";
const SPECULAR_NEEDLE = "vec4 envMapColor = textureCubeUV( envMap, envMapRotation * reflectVec, roughness );";
const DIFFUSE_NEEDLE = "vec3 diffuse = material.diffuseContribution * ( 1.0 - totalScatteringDielectric );";
const OCCLUSION_NEEDLE =
  "reflectedLight.indirectSpecular *= computeSpecularOcclusion( dotNV, ambientOcclusion, material.roughness );";
const VIEW_NEEDLE = "vec3 geometryViewDir = ( isOrthographic ) ? vec3( 0, 0, 1 ) : normalize( vViewPosition );";

/**
 * Switches physical and standard materials to RealityKit's shading while `texture` is set (null switches back):
 * - specular light read from the object studio's exact chain at lod = roughness * 7;
 * - diffuse kept to what the specular colour leaves: RealityKit's preintegrated BRDF scales diffuse by
 *   (1 - F0) with F0 already mixed by metallic (CoreRE computePbrPreintegratedBrdf); three subtracts only the
 *   dielectric share, so a part-metal (the logo at 0.4, the frosted glass at 0.67-0.87) read far too light: a white
 *   sphere at metallic 0.7, RealityKit 89, three 146; 99 with this;
 * - the view vector from the camera's position even for the orthographic camera, as RealityKit (its global
 *   constants carry the camera position, read from a frame capture): surfaces away from the frame's centre see the
 *   studio from a slightly different angle, which lit the 18 Pro's camera plateau (head-on Silver 145 -> 155,
 *   RealityKit 156). The whole-phone mean error with this and the 0.55 default roughness: 6.9 -> 4.0 levels.
 * - baked occlusion scales specular as plainly as diffuse: RealityKit multiplies all indirect light by the AO and
 *   compiles its cone specular occlusion out (EnableSpecularOcclusion 0 in every pipeline of a frame capture);
 * Materials take the uniforms' values when they compile, so this is set before a device's materials first render.
 */
export function useObjectStudioShading(texture: Texture | null): void {
  const envmap = ShaderChunk.envmap_physical_pars_fragment;
  const lights = ShaderChunk.lights_physical_pars_fragment;
  if (!envmap.includes(MARKER)) {
    const begin = ShaderChunk.lights_fragment_begin;
    const occlusion = ShaderChunk.aomap_fragment;
    if (
      !envmap.includes(SPECULAR_NEEDLE) ||
      !lights.includes(DIFFUSE_NEEDLE) ||
      !begin.includes(VIEW_NEEDLE) ||
      !occlusion.includes(OCCLUSION_NEEDLE)
    )
      throw new Error("three's physical shading chunks changed; review the object studio.");
    // Declared outside USE_ENVMAP: the lights chunk, included later, reads the switch too.
    ShaderChunk.envmap_physical_pars_fragment = `${MARKER}\nuniform sampler2D cmfSpecular;\nuniform float cmfObjectStudio;\n${envmap.replace(
      SPECULAR_NEEDLE,
      `${SPECULAR_NEEDLE}
			if ( cmfObjectStudio > 0.5 ) {
				vec3 cmfDir = normalize( envMapRotation * reflectVec );
				vec2 cmfUv = vec2( atan( cmfDir.z, cmfDir.x ) * RECIPROCAL_PI2 + 0.5, 0.5 - asin( clamp( cmfDir.y, - 1.0, 1.0 ) ) * RECIPROCAL_PI );
				envMapColor = vec4( vec3( textureLod( cmfSpecular, cmfUv, roughness * ${ROUGHNESS_LEVELS}.0 ).r ), 1.0 );
			}`,
    )}`;
    // Compiled for STANDARD materials only (three's own guard), where the switch is declared.
    ShaderChunk.aomap_fragment = occlusion.replace(
      OCCLUSION_NEEDLE,
      "reflectedLight.indirectSpecular *= mix( computeSpecularOcclusion( dotNV, ambientOcclusion, material.roughness ), ambientOcclusion, step( 0.5, cmfObjectStudio ) );",
    );
    // Lambert and Phong share this chunk without the switch: only STANDARD materials read it.
    ShaderChunk.lights_fragment_begin = begin.replace(
      VIEW_NEEDLE,
      `#ifdef STANDARD
vec3 geometryViewDir = ( isOrthographic && cmfObjectStudio < 0.5 ) ? vec3( 0, 0, 1 ) : normalize( vViewPosition );
#else
${VIEW_NEEDLE}
#endif`,
    );
    ShaderChunk.lights_physical_pars_fragment = lights.replace(
      DIFFUSE_NEEDLE,
      "vec3 diffuse = material.diffuseContribution * ( 1.0 - mix( totalScatteringDielectric, material.specularColorBlended, step( 0.5, cmfObjectStudio ) ) );",
    );
  }
  for (const shader of [ShaderLib.physical, ShaderLib.standard]) {
    shader.uniforms.cmfSpecular = { value: texture };
    shader.uniforms.cmfObjectStudio = { value: texture ? 1 : 0 };
  }
}
