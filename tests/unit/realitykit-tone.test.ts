// RealityKit's look in three: its tone curve as measured from ARView, and the USD composer corrections it relies on.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applySourcePatches, usdComposerPatches } from "../../build/usd-composer-patches.ts";
import { buildToneCurve, evalToneCurve, REALITYKIT_TONE } from "../../src/render/realitykit-tone.ts";

// ARView, unlit quads of known linear value through its post-process tone mapping, read back as 8-bit sRGB
// (2026-11-28, macOS 27.2).
const MEASURED: readonly [number, number][] = [
  [0.004, 3],
  [0.008, 8],
  [0.016, 18],
  [0.03, 32],
  [0.05, 47],
  [0.08, 64],
  [0.12, 81],
  [0.18, 101],
  [0.25, 119],
  [0.35, 140],
  [0.5, 164],
  [0.7, 188],
  [1, 213],
  [1.4, 235],
  [2, 255],
  [4, 255],
];
const srgb = (l: number): number => 255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055);

describe("RealityKit's tone curve", () => {
  it("reproduces what ARView shows, step by step, within a level and a half", () => {
    const curve = buildToneCurve(REALITYKIT_TONE);
    for (const [linear, shown] of MEASURED) {
      expect(Math.abs(srgb(Math.min(1, evalToneCurve(curve, linear))) - shown), `at ${linear}`).toBeLessThan(1.5);
    }
  });

  it("is continuous and never falls across its three segments", () => {
    const curve = buildToneCurve(REALITYKIT_TONE);
    let last = 0;
    for (let x = 0; x <= 3; x += 0.0005) {
      const y = evalToneCurve(curve, x);
      expect(y).toBeGreaterThanOrEqual(last - 1e-9);
      expect(y - last).toBeLessThan(0.01);
      last = y;
    }
  });
});

describe("three's USD composer, corrected", () => {
  const composer = readFileSync(
    new URL("../../node_modules/three/examples/jsm/loaders/usd/USDComposer.js", import.meta.url),
    "utf8",
  );
  const patched = applySourcePatches(composer, usdComposerPatches);

  it("reads UsdPreviewSurface colours as the linear values they are", () => {
    const preview = patched.slice(patched.indexOf("_applyPreviewSurface( material, shaderPath ) {"));
    const body = preview.slice(0, preview.indexOf("_applyOpenPBRSurface"));
    expect(body).not.toMatch(/setRGB\([^)]*SRGBColorSpace/);
  });

  it("starts an unset roughness at RealityKit's 0.55 and unpacks a scale-and-bias normal once", () => {
    expect(patched).toContain("_applyPreviewSurface( material, shaderPath ) {\n\n\t\tmaterial.roughness = 0.55;");
    expect(patched).toContain("Math.abs( bias[ 0 ] + scale[ 0 ] / 2 ) < 1e-4 ? 0.5 : 1");
  });
});
