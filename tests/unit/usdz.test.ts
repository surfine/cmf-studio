// The browser USDZ exporter on small hand-made archives and on the shipped
// MacBook and 18 Pro assets. Ported from the desk's exporter contract.

import { readFileSync } from "node:fs";
import { unzipSync, zipSync } from "three/addons/libs/fflate.module.js";
import { describe, expect, it } from "vitest";
import {
  ACCESSORY_FOLDER,
  applyHingeToUsda,
  mergeAccessoryUsdz,
  normalizeRecipe,
  repackageUsdz,
} from "../../src/export/usdz.ts";
import type { ExportRecipe } from "../../src/model/recipe.ts";
import { NEO_HINGE, neoTransform } from "../../src/motion/hinge.ts";

const asset = (name: string) => readFileSync(new URL(`../../public/assets/${name}`, import.meta.url));
const arrayBuffer = (bytes: Uint8Array): ArrayBuffer => bytes.slice().buffer;

const recipe: ExportRecipe = {
  modelId: "iphone-17-standard",
  parts: { frame: "red", backGlass: "blue", actionButton: "red", usbC: "blue" },
  colors: [
    { id: "red", hex: "#ff0000" },
    { id: "blue", hex: "#0000ff" },
  ],
  exactMeshParts: { body: "frame", back: "backGlass" },
  exactOnly: false,
  slug: "test-phone",
};

const usda = `#usda 1.0
(
    defaultPrim = "phone"
)

def Xform "phone"
{
    def Mesh "body"
    {
        point3f[] points = [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0), (0, 0, 1), (1, 0, 1), (1, 1, 1), (0, 1, 1)]
        rel material:binding = </phone/materials/base>
    }

    def Mesh "back"
    {
        point3f[] points = [(0, -1, 0), (1, -1, 0), (1, -1, 1), (0, -1, 1), (0, -1.8, 0), (1, -1.8, 0), (1, -1.8, 1), (0, -1.8, 1)]
        rel material:binding = </phone/materials/base>
    }

    def Material "base"
    {
        color3f inputs:diffuseColor = (0.5, 0.5, 0.5)
    }
}
`;

describe("recipe normalisation", () => {
  it("maps the UI's part names onto the USD part names, with hidden parts following their visible ones", () => {
    const normalized = normalizeRecipe(recipe);
    expect(normalized.parts.actionOrSim).toBe("red");
    expect(normalized.parts.frameSide).toBe("red");
    expect(normalized.parts.screwOrSpeaker).toBe("blue");
  });

  it("clamps the MacBook's fold", () => {
    const neo = { ...recipe, modelId: "macbook-neo" };
    expect(normalizeRecipe({ ...neo, fold: -1 }).fold).toBe(0);
    expect(normalizeRecipe({ ...neo, fold: 2 }).fold).toBe(1);
  });
});

describe("repackaging", () => {
  const payload = Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7]);
  const input = zipSync({ "model.usda": new TextEncoder().encode(usda), "payload.bin": payload }, { level: 6 });
  const result = repackageUsdz(arrayBuffer(input), recipe);
  const entries = unzipSync(result.bytes);
  const output = new TextDecoder().decode(entries["model.usda"]);

  it("keeps other entries byte for byte and recolours the layer", () => {
    expect(entries["payload.bin"]).toEqual(payload);
    expect(output).not.toBe(usda);
  });

  it("clones one material per recoloured surface and rebinds each mesh to its clone", () => {
    expect(output).toMatch(/def Material "base__frame_red"/);
    expect(output).toMatch(/def Material "base__backGlass_blue"/);
    expect(output).toMatch(/rel material:binding = <\/phone\/materials\/base__frame_red>/);
    expect(output).toMatch(/rel material:binding = <\/phone\/materials\/base__backGlass_blue>/);
    expect(result.stats.materialCloneCount).toBe(2);
  });
});

describe("the MacBook hinge", () => {
  const entries = unzipSync(new Uint8Array(asset("macbook-neo-open.usdz")));
  const rootName = Object.keys(entries).find((name) => name.endsWith(".usda"));
  const source = new TextDecoder().decode(rootName ? entries[rootName] : new Uint8Array());

  it.each([0, 0.37, 0.5, 1])("at %s keeps every mesh byte-identical and the pivot fixed", (progress) => {
    const output = applyHingeToUsda(source, normalizeRecipe({ ...recipe, modelId: "macbook-neo", fold: progress }));
    const { degrees, radians, translation } = neoTransform(progress);
    expect(output.includes(`float3 xformOp:rotateXYZ = (${degrees}, 0, 0)`)).toBe(true);
    const stripped = output.replace(
      /\n {8}double3 xformOp:translate = [^\n]+\n {8}float3 xformOp:rotateXYZ = [^\n]+\n {8}uniform token\[\] xformOpOrder = [^\n]+\n/,
      "",
    );
    expect(stripped === source).toBe(true);
    const [, y, z] = NEO_HINGE.pivot;
    expect(Math.abs(Math.cos(radians) * y - Math.sin(radians) * z + translation[1] - y)).toBeLessThan(1e-10);
    expect(Math.abs(Math.sin(radians) * y + Math.cos(radians) * z + translation[2] - z)).toBeLessThan(1e-10);
  });

  it("is closed at 110° and flat open at 0°", () => {
    expect(Math.abs(neoTransform(1).degrees)).toBeLessThan(1e-10);
    expect(neoTransform(0).degrees).toBe(110);
  });
});

describe("the iPhone 18 Pro asset", () => {
  const bytes = asset("iphone-18-pro.usdz");
  const entries = unzipSync(new Uint8Array(bytes));
  const source = new TextDecoder().decode(entries["model.usda"]);

  it("is the prepared component with every texture it names packaged", () => {
    expect(source.includes('def Xform "UBGArkKGrAMRRnj"')).toBe(true);
    for (const [, name] of source.matchAll(/@([^@]+)@/g)) expect(entries[name ?? ""], name).toBeDefined();
  });

  it("exports its real back-glass materials in a new finish", () => {
    const result = repackageUsdz(arrayBuffer(new Uint8Array(bytes)), {
      ...recipe,
      modelId: "iphone-18-pro",
      parts: { backGlass: "red" },
      colors: [{ id: "red", hex: "#ff0000" }],
      exactMeshParts: { tSzbeyqDWPqajtE: "backGlass", lHgsWfYosJjEHHx: "backGlass" },
      exactOnly: true,
    });
    expect(result.stats.materialCloneCount).toBeGreaterThan(0);
  }, 60_000);
});

// Where each entry's bytes start, read from the local headers (USDZ wants every one on a 64-byte boundary).
function dataOffsets(zip: Uint8Array): Record<string, number> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const offsets: Record<string, number> = {};
  let at = 0;
  while (view.getUint32(at, true) === 0x04034b50) {
    const size = view.getUint32(at + 18, true);
    const nameLength = view.getUint16(at + 26, true);
    const extraLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(zip.subarray(at + 30, at + 30 + nameLength));
    offsets[name] = at + 30 + nameLength + extraLength;
    at = offsets[name] + size;
  }
  return offsets;
}

describe("the outfit in the device's package", () => {
  const encode = (text: string) => new TextEncoder().encode(text);
  // The shape three's USDZExporter writes: the holder under /Root/Scenes/Scene, /Materials beside /Root.
  const exported = `#usda 1.0
(
\tdefaultPrim = "Root"
\tmetersPerUnit = 1
\tupAxis = "Y"
)

def Xform "Root"
{
\tdef Scope "Scenes"
\t{
\t\tdef Xform "Scene"
\t\t{
\t\t\tdef Xform "CMFAccessories"
\t\t\t{
\t\t\t\tdef Xform "Case"
\t\t\t\t{
\t\t\t\t\tdef Xform "shell" (
\t\t\t\t\t\tprepend references = @./geometries/Geometry_7.usda@</Geometry>
\t\t\t\t\t)
\t\t\t\t\t{
\t\t\t\t\t\trel material:binding = </Materials/Material_3>
\t\t\t\t\t}
\t\t\t\t}
\t\t\t}
\t\t}
\t}
}

def "Materials"
{
\tdef Material "Material_3"
\t{
\t\ttoken outputs:surface.connect = </Materials/Material_3/PreviewSurface.outputs:surface>
\t\tdef Shader "Texture_1_diffuse"
\t\t{
\t\t\tasset inputs:file = @textures/Texture_1_false.png@
\t\t}
\t}
}
`;
  const geometry = `#usda 1.0
(
\tdefaultPrim = "Root"
\tmetersPerUnit = 1
\tupAxis = "Y"
)

def "Geometry"
{
\tdef Mesh "Geometry"
\t{
\t\tint[] faceVertexCounts = [3]
\t}
}
`;
  const device = zipSync({ "model.usda": encode(usda), "phone/": new Uint8Array(), "phone/tex.png": encode("png") });
  const accessories = zipSync({
    "model.usda": encode(exported),
    "geometries/Geometry_7.usda": encode(geometry),
    "textures/Texture_1_false.png": encode("png bytes"),
  });
  const merged = mergeAccessoryUsdz(device, accessories, new Set(["geometries/Geometry_7.usda"]));
  const entries = unzipSync(merged);
  const root = new TextDecoder().decode(entries["model.usda"]);

  it("keeps the device's layer first and drops folder entries", () => {
    expect(Object.keys(entries)[0]).toBe("model.usda");
    expect(Object.keys(entries).some((name) => name.endsWith("/"))).toBe(false);
    expect(new TextDecoder().decode(entries["phone/tex.png"])).toBe("png");
  });

  it("puts the accessories and their materials under the device's default prim, every path following them", () => {
    const inside = root.slice(root.indexOf('def Xform "phone"'));
    expect(inside).toContain('def Xform "CMFAccessories"');
    expect(inside.indexOf('def "Materials"')).toBeGreaterThan(inside.indexOf('def Xform "CMFAccessories"'));
    expect(root).not.toMatch(/<\/Materials\//);
    expect(root).toContain("</phone/CMFAccessories/Materials/Material_3>");
    for (const [, name] of root.matchAll(/@\.?\/?([^@]+)@/g)) expect(entries[name ?? ""], name).toBeDefined();
  });

  it("writes geometry in the device's units and marks two-sided surfaces", () => {
    const layer = new TextDecoder().decode(entries[`${ACCESSORY_FOLDER}/geometries/Geometry_7.usda`]);
    expect(layer).toContain("metersPerUnit = 0.01");
    expect(layer).toMatch(/def Mesh "Geometry"\s*\{\n\t\tuniform bool doubleSided = 1/);
  });

  it("starts every entry on a 64-byte boundary", () => {
    const offsets = dataOffsets(merged);
    expect(Object.keys(offsets).length).toBe(Object.keys(entries).length);
    for (const [name, offset] of Object.entries(offsets)) expect(offset % 64, name).toBe(0);
  });
});
