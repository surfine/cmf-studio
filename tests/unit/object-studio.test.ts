// The phones' light: our object studio's prefiltered chain, and the shading switch that reads it.

import { readFileSync } from "node:fs";
import { ShaderChunk, ShaderLib, Texture } from "three";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM tooling script, no declarations
import { prefilter, studioRadiance } from "../../../../tooling/cmf-studio-light.mjs";
import { OBJECT_STUDIO_LEVELS, parseObjectStudio, useObjectStudioShading } from "../../src/render/object-studio.ts";

const chainFile = readFileSync(new URL("../../public/assets/environment/object-studio.bin", import.meta.url));
const params = JSON.parse(readFileSync(new URL("../../../../tooling/cmf-object-studio.json", import.meta.url), "utf8"));
const asBuffer = (bytes: Buffer): ArrayBuffer =>
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

describe("the object studio", () => {
  it("prefilters without gaining or losing light: a uniform sky stays the same at every roughness", () => {
    const flat = new Float32Array(32 * 16).fill(0.7);
    for (const alpha of [0.02, 0.25, 1]) {
      const out: Float32Array = prefilter(flat, 32, 16, alpha, 8, 4);
      for (const value of out) expect(value).toBeCloseTo(0.7, 5);
    }
  });

  it("keeps the key where RealityKit's studio has it: up and to the viewer's right, far brighter than the floor", () => {
    const at = (u: number, latDeg: number): number => {
      const phi = (u - 0.5) * 2 * Math.PI;
      const lat = (latDeg * Math.PI) / 180;
      const d = [Math.cos(lat) * Math.cos(phi), Math.sin(lat), Math.cos(lat) * Math.sin(phi)];
      return studioRadiance(params, d, lat, phi);
    };
    expect(at(params.key.u, params.key.lat)).toBeGreaterThan(8);
    expect(at(0.75, 0)).toBeLessThan(0.05); // the black backdrop straight behind the camera
    expect(at(0.5, -60)).toBeGreaterThan(0.3); // the floor
  });

  it("ships a complete chain: every level from 512 x 256 down to 1 x 1, and refuses a short file", () => {
    const studio = parseObjectStudio(asBuffer(chainFile));
    expect(studio.specular.mipmaps).toHaveLength(OBJECT_STUDIO_LEVELS);
    expect(studio.specular.mipmaps.at(-1)).toMatchObject({ width: 1, height: 1 });
    expect(studio.equirect.image).toMatchObject({ width: 512, height: 256 });
    expect(() => parseObjectStudio(asBuffer(chainFile.subarray(0, chainFile.length - 2)))).toThrow();
  });

  it("switches three's physical shading to the chain, RealityKit's diffuse share and its view vector, and back", () => {
    const texture = new Texture();
    useObjectStudioShading(texture);
    expect(ShaderChunk.envmap_physical_pars_fragment).toContain("textureLod( cmfSpecular");
    expect(ShaderChunk.lights_physical_pars_fragment).toContain(
      "material.specularColorBlended, step( 0.5, cmfObjectStudio )",
    );
    expect(ShaderChunk.lights_fragment_begin).toContain("( isOrthographic && cmfObjectStudio < 0.5 )");
    expect(ShaderChunk.aomap_fragment).toContain("ambientOcclusion, step( 0.5, cmfObjectStudio )");
    expect(ShaderLib.physical.uniforms.cmfObjectStudio?.value).toBe(1);
    expect(ShaderLib.standard.uniforms.cmfSpecular?.value).toBe(texture);
    useObjectStudioShading(null);
    expect(ShaderLib.physical.uniforms.cmfObjectStudio?.value).toBe(0);
  });
});
