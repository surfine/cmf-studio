// RealityKit's tone curve, so a device reads the way Apple's own AR viewer shows it.
//
// RealityFoundation's ToneMappingComponent (macOS 27 SDK) exposes the curve's controls and their defaults: toe
// strength 0.25, toe length 0.37, shoulder strength 1.0, shoulder length 0.7, shoulder angle 1.0, exposure 0. These
// are the user parameters of John Hable's piecewise power curve ("Filmic Tonemapping with Piecewise Power Curves",
// 2017, MIT-licensed reference code): a power-law toe, a linear middle and a power-law shoulder, built so the curve
// and its slope are continuous. This file is that construction, evaluated once in TypeScript and handed to the
// shader as constants. Gamma is 1 (RealityKit does not expose one).

import { ShaderChunk } from "three";

export interface ToneCurveUser {
  readonly toeStrength: number;
  readonly toeLength: number;
  readonly shoulderStrength: number;
  readonly shoulderLength: number;
  readonly shoulderAngle: number;
}

// What RealityKit actually runs, measured 2026-11-28: unlit quads of known linear value through ARView's tone mapping
// (UnlitMaterial applyPostProcessToneMap), read back, fitted. Only the toe length differs from the SDK's published
// defaults (0.37): 0.11 fits 16 steps from 0.001 to 1.4 within 0.22 sRGB levels (0.37 missed by 6.8).
export const REALITYKIT_TONE: ToneCurveUser = {
  toeStrength: 0.25,
  toeLength: 0.11,
  shoulderStrength: 1,
  shoulderLength: 0.7,
  shoulderAngle: 1,
};

/** One power segment: y = exp(lnA + B ln((x - offsetX) scaleX)) scaleY + offsetY, 0 where the base is not positive. */
export interface Segment {
  offsetX: number;
  offsetY: number;
  scaleX: number;
  scaleY: number;
  lnA: number;
  B: number;
}

export interface ToneCurve {
  /** 1 / white point: input is multiplied by this before the segments. */
  readonly invW: number;
  readonly x0: number;
  readonly x1: number;
  readonly segments: readonly [Segment, Segment, Segment];
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

function evalSegment(segment: Segment, x: number): number {
  const base = (x - segment.offsetX) * segment.scaleX;
  const y = base > 0 ? Math.exp(segment.lnA + segment.B * Math.log(base)) : 0;
  return y * segment.scaleY + segment.offsetY;
}

/** lnA and B of y = A x^B through (x, y) with slope m. */
function solveAB(x: number, y: number, m: number): { lnA: number; B: number } {
  const B = (m * x) / y;
  return { lnA: Math.log(y) - B * Math.log(x), B };
}

export function buildToneCurve(user: ToneCurveUser): ToneCurve {
  const toeStrength = clamp01(user.toeStrength);
  const toeLength = clamp01(user.toeLength);
  const shoulderAngle = clamp01(user.shoulderAngle);
  const shoulderLength = Math.max(1e-5, clamp01(user.shoulderLength));
  const shoulderStrength = Math.max(0, user.shoulderStrength);

  // Direct parameters (the toe reaches at most halfway).
  const x0raw = toeLength * 0.5;
  const y0 = (1 - toeStrength) * x0raw;
  const remainingY = 1 - y0;
  const y1Offset = (1 - shoulderLength) * remainingY;
  const x1raw = x0raw + y1Offset;
  const y1 = y0 + y1Offset;
  const W = x0raw + remainingY + (2 ** shoulderStrength - 1);
  const overshootXraw = W * 2 * shoulderAngle * shoulderStrength;
  const overshootY = 0.5 * shoulderAngle * shoulderStrength;

  // Normalised so the white point is 1.
  const x0 = x0raw / W;
  const x1 = x1raw / W;
  const overshootX = overshootXraw / W;

  // Linear middle.
  const m = x1 === x0 ? 1 : (y1 - y0) / (x1 - x0);
  const b = y0 - m * x0;
  const mid: Segment = { offsetX: -(b / m), offsetY: 0, scaleX: 1, scaleY: 1, lnA: Math.log(m), B: 1 };
  const toe: Segment = { offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1, ...solveAB(x0, Math.max(1e-5, y0), m) };
  const shoulderX = 1 + overshootX - x1;
  const shoulderY = 1 + overshootY - Math.max(1e-5, y1);
  const shoulder: Segment = {
    offsetX: 1 + overshootX,
    offsetY: 1 + overshootY,
    scaleX: -1,
    scaleY: -1,
    ...solveAB(shoulderX, shoulderY, m),
  };
  // Scale so the white point lands on exactly 1.
  const invScale = 1 / evalSegment(shoulder, 1);
  for (const segment of [toe, mid, shoulder]) {
    segment.offsetY *= invScale;
    segment.scaleY *= invScale;
  }
  return { invW: 1 / W, x0, x1, segments: [toe, mid, shoulder] };
}

export function evalToneCurve(curve: ToneCurve, x: number): number {
  const normX = x * curve.invW;
  const index = normX < curve.x0 ? 0 : normX < curve.x1 ? 1 : 2;
  return evalSegment(curve.segments[index], normX);
}

const f = (value: number): string => (Number.isInteger(value) ? `${value}.0` : `${value}`);

function segmentGlsl(name: string, segment: Segment): string {
  return `float ${name}( float x ) {
  float base = ( x - ${f(segment.offsetX)} ) * ${f(segment.scaleX)};
  float y = base > 0.0 ? exp( ${f(segment.lnA)} + ${f(segment.B)} * log( base ) ) : 0.0;
  return y * ${f(segment.scaleY)} + ${f(segment.offsetY)};
}`;
}

/**
 * Makes three's CustomToneMapping the RealityKit curve. Idempotent; the chunk is global to three, and CMF Studio is
 * the only user of CustomToneMapping on its page.
 */
export function installRealityKitToneMapping(user: ToneCurveUser = REALITYKIT_TONE): void {
  const marker = "/* realitykit tone curve */";
  if (ShaderChunk.tonemapping_pars_fragment.includes(marker)) return;
  const curve = buildToneCurve(user);
  const [toe, mid, shoulder] = curve.segments;
  const glsl = `${marker}
${segmentGlsl("rkToe", toe)}
${segmentGlsl("rkMid", mid)}
${segmentGlsl("rkShoulder", shoulder)}
float rkCurve( float x ) {
  float n = x * ${f(curve.invW)};
  return n < ${f(curve.x0)} ? rkToe( n ) : ( n < ${f(curve.x1)} ? rkMid( n ) : rkShoulder( n ) );
}
vec3 CustomToneMapping( vec3 color ) {
  color *= toneMappingExposure;
  return clamp( vec3( rkCurve( color.r ), rkCurve( color.g ), rkCurve( color.b ) ), 0.0, 1.0 );
}`;
  ShaderChunk.tonemapping_pars_fragment = ShaderChunk.tonemapping_pars_fragment.replace(
    "vec3 CustomToneMapping( vec3 color ) { return color; }",
    glsl,
  );
}

/**
 * RealityKit's specular anti-aliasing ("NDF filtering", read from CoreRE's fsRealityPbr: computeFilteredRoughness):
 * the screen-space change of the *normal-mapped* normal widens the GGX lobe, alpha' = sqrt(saturate(alpha^2 + k)) with
 * alpha = r^2 and k = min(0.25 (|dn/dx|^2 + |dn/dy|^2), 0.18) (Tokuyoshi and Kaplanyan's filter). Three widens by the
 * geometric normal only, so a fine normal map (Apple's frosted glass, its blasted metal) never roughens the
 * highlight it should. This replaces three's geometric term with RealityKit's. Idempotent and global, like the curve.
 */
export function installRealityKitSpecularFilter(): void {
  const marker = "/* realitykit ndf filtering */";
  const chunk = ShaderChunk.lights_physical_fragment;
  if (chunk.includes(marker)) return;
  // three's roughness lines (the bundle drops a comment and a newline the source has); the geometric term itself
  // stays declared, the clearcoat still reads it.
  const lines =
    /material\.roughness = max\( roughnessFactor, 0\.0525 \);[^\n]*\n?material\.roughness \+= geometryRoughness;\s*material\.roughness = min\( material\.roughness, 1\.0 \);/;
  if (!lines.test(chunk))
    throw new Error("three's lights_physical_fragment changed; review the RealityKit specular filter.");
  ShaderChunk.lights_physical_fragment = chunk.replace(
    lines,
    `${marker}
vec3 rkDx = dFdx( normal );
vec3 rkDy = dFdy( normal );
float rkKernel = min( 0.25 * ( dot( rkDx, rkDx ) + dot( rkDy, rkDy ) ), 0.18 );
float rkAlpha = roughnessFactor * roughnessFactor;
material.roughness = max( sqrt( sqrt( clamp( rkAlpha * rkAlpha + rkKernel, 0.0, 1.0 ) ) ), 0.0525 );`,
  );
}
