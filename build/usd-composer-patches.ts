// Corrections to three's USDComposer.js, applied at build time. Each needle
// must be present verbatim: when three changes the code around it, the build
// fails instead of shipping an unpatched composer.

export interface SourcePatch {
  readonly needle: string;
  readonly replacement: string;
  /** What the build says when the needle is gone. */
  readonly missing: string;
}

// The texture cache keyed a texture by its file alone. The same image bound to
// two UV channels then came back on the first channel for both.
const uvChannelTextureCache: SourcePatch = {
  needle: "let cacheKey = filePath;",
  replacement: "let cacheKey = filePath + ':uv' + uvChannel;",
  missing: "Three.js USD texture cache implementation changed; review the UV-channel patch.",
};

// Apple's Pro Max uses Maya-style pivot suffixes on translate ops. USD allows
// any suffix; three recognizes only ':pivot', so those prims rotated around the
// origin and the aperture blades protruded through the camera rim.
//
// The suffix list is a census, not a guess. Counting every opName the composer
// was asked to compose (2026-09-12):
//
//   iphone-17-pro.usdz      xformOp:translate:pivot x122
//   iphone-17-pro-max.usdz  xformOp:translate:pivot x180
//                           xformOp:translate:rotatePivot x2
//                           xformOp:translate:scalePivot x2
//
// So ':rotatePivot' is required, and the Pro is untouched by any form of this
// patch: it carries no named pivot at all.
//
// ':scalePivot' is deliberately absent: applying it folds the Pro Max
// enclosure into a chrome ribbon (verified by A/B with the camera framed). A
// scale pivot has to bracket the scale op and cancel against its own inverse,
// and these assets carry no '!invert!' entries, so composing one as a
// standalone translation never cancels.
const namedPivotMatch: SourcePatch = {
  needle: "opName === 'xformOp:translate:pivot'",
  replacement: "( opName === 'xformOp:translate:pivot' || opName === 'xformOp:translate:rotatePivot' )",
  missing: "Three.js USD transform implementation changed; review named-pivot support.",
};

// With the match widened, the pivot's value has to be read under the op's own
// name rather than the one suffix three knew.
const namedPivotValue: SourcePatch = {
  needle: "const t = data[ 'xformOp:translate:pivot' ];",
  replacement: "const t = data[ opName ];",
  missing: namedPivotMatch.missing,
};

// Apple's materials carry two surfaces: a plain UsdPreviewSurface, the fallback
// for renderers without RealityKit, and a MaterialX graph for RealityKit. Three
// applied both in turn, so the graph won; where it runs through nodes three
// cannot evaluate (the 18 Pro's display: ND_mix_color3 over the wallpaper), the
// result was wrong, and the 18 Pro's screen rendered pure white (2026-11-27).
// When a material has the plain surface, only the plain surface is applied.
const preferPreviewSurface: SourcePatch = {
  needle: "if ( infoId === 'UsdPreviewSurface' || infoId === 'ND_UsdPreviewSurface_surfaceshader' ) {",
  replacement:
    "if ( infoId === 'UsdPreviewSurface' || ( infoId === 'ND_UsdPreviewSurface_surfaceshader' && ! shaderPaths.some( ( other ) => ( this._getAttributes( other )[ 'info:id' ] || this.specsByPath[ other ]?.fields[ 'info:id' ] ) === 'UsdPreviewSurface' ) ) ) {",
  missing: "Three.js USD material implementation changed; review the preview-surface preference patch.",
};

// An unset UsdPreviewSurface roughness: three's MeshPhysicalMaterial starts at
// 1.0, so a surface that leaves it unset (the 18 Pro's back glass) came out
// fully rough. The spec says 0.5; RealityKit, whose render Apple's assets are
// judged in, reads it as about 0.55 (a flat 0.77 / metallic 0.67 quad: unset
// 178.5, 0.5 175.3, 0.6 182.4, 2026-11-28). An authored value or map still
// overrides it.
const previewSurfaceRoughnessDefault: SourcePatch = {
  needle: "\t_applyPreviewSurface( material, shaderPath ) {\n",
  replacement: "\t_applyPreviewSurface( material, shaderPath ) {\n\n\t\tmaterial.roughness = 0.55;\n",
  missing: "Three.js USD preview-surface implementation changed; review the roughness-default patch.",
};

// A UsdUVTexture feeding a normal unpacks it itself: scale (2, 2, 2) and bias
// (-1, -1, -1) are just n = 2t - 1. Three's normal map already unpacks, so
// taking the scale as normalScale doubled every such normal. When the bias is
// the scale's own half, the remaining strength is scale / 2.
const normalMapUnpack: SourcePatch = {
  needle: "material.normalScale = new Vector2( scale[ 0 ], scale[ 1 ] );",
  replacement:
    "const bias = material.normalMap.userData.bias; const unpack = bias && Math.abs( bias[ 0 ] + scale[ 0 ] / 2 ) < 1e-4 ? 0.5 : 1; material.normalScale = new Vector2( scale[ 0 ] * unpack, scale[ 1 ] * unpack );",
  missing: "Three.js USD normal-map implementation changed; review the normal-unpack patch.",
};

// UsdPreviewSurface colour inputs (diffuseColor, emissiveColor, specularColor
// and a texture's scale) are linear values. Three decoded them as sRGB, so
// every authored colour came out darker, worst for dark finishes: the 18 Pro's
// black frame (0.027) rendered at 0.002. Read them in the working (linear)
// space. Each needle's first occurrence is the preview surface; the OpenPBR
// copies further down are not touched. Found 2026-11-28 by rendering one test
// file of spheres in RealityKit and in three under the same light.
const linearPreviewColours: readonly SourcePatch[] = [
  "material.color.setRGB( color[ 0 ], color[ 1 ], color[ 2 ], SRGBColorSpace );",
  "material.color.setRGB( scale[ 0 ], scale[ 1 ], scale[ 2 ], SRGBColorSpace );",
  "material.emissive.setRGB( color[ 0 ], color[ 1 ], color[ 2 ], SRGBColorSpace );",
  "material.emissive.setRGB( scale[ 0 ], scale[ 1 ], scale[ 2 ], SRGBColorSpace );",
  "material.specularColor.setRGB( color[ 0 ], color[ 1 ], color[ 2 ], SRGBColorSpace );",
  "material.specularColor.setRGB( scale[ 0 ], scale[ 1 ], scale[ 2 ], SRGBColorSpace );",
].map((needle) => ({
  needle,
  replacement: needle.replace(", SRGBColorSpace );", " );"),
  missing: "Three.js USD preview-surface colours changed; review the linear-colour patch.",
}));

export const usdComposerPatches: readonly SourcePatch[] = [
  ...linearPreviewColours,
  uvChannelTextureCache,
  namedPivotMatch,
  namedPivotValue,
  preferPreviewSurface,
  previewSurfaceRoughnessDefault,
  normalMapUnpack,
];

/** Applies every patch, or throws the first missing needle's message. */
export function applySourcePatches(source: string, patches: readonly SourcePatch[]): string {
  const absent = patches.find((patch) => !source.includes(patch.needle));
  if (absent) throw new Error(absent.missing);
  return patches.reduce((text, patch) => text.replace(patch.needle, patch.replacement), source);
}
