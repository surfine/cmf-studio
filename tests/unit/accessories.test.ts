import { existsSync, readFileSync } from "node:fs";
import { BufferAttribute, BufferGeometry } from "three";
import { describe, expect, it } from "vitest";
import { ACCESSORIES, MODELS } from "../../src/model/catalog.ts";
import { accessoriesFor } from "../../src/model/models.ts";
import { defaultRecipe, readStore, restoreRecipe, saveIn, withAccessory } from "../../src/model/recipe.ts";
import { lookFor, lookNames, softenVertexColours } from "../../src/render/accessories.ts";
import { en } from "../../src/strings/en.ts";
import { zh } from "../../src/strings/zh.ts";

const TECHWOVEN = { id: "techwoven-case-18-pro", finish: "olive" };
const SILICONE = { id: "silicone-case-18-pro", finish: "crispBlue" };
const WALLET = { id: "finewoven-wallet", finish: "wildflowerBlue" };
const PUBLIC = new URL("../../public/", import.meta.url);

/** Material names in a GLB's JSON chunk. */
function glbMaterials(url: URL): string[] {
  const data = readFileSync(url);
  const length = data.readUInt32LE(12);
  const json = JSON.parse(data.subarray(20, 20 + length).toString("utf8")) as { materials?: { name?: string }[] };
  return (json.materials ?? []).map((material) => material.name ?? "");
}

describe("accessories", () => {
  it("every accessory fits a real device and names every finish in both languages", () => {
    const ids = new Set(MODELS.map((model) => model.id));
    for (const accessory of ACCESSORIES) {
      expect(accessory.fits.every((id) => ids.has(id))).toBe(true);
      expect(accessory.finishes.length).toBeGreaterThan(0);
      expect(en[accessory.labelKey] && zh[accessory.labelKey]).toBeTruthy();
      for (const finish of accessory.finishes) {
        expect(en[finish.labelKey]).toBeTruthy();
        expect(zh[finish.labelKey]).toBeTruthy();
      }
    }
  });

  it("the iPhone 18 Pro offers three cases and the wallet; other devices none", () => {
    const offered = accessoriesFor("iphone-18-pro");
    expect(offered.filter((entry) => entry.slot === "case").map((entry) => entry.id)).toEqual([
      "techwoven-case-18-pro",
      "silicone-case-18-pro",
      "clear-case-18-pro",
    ]);
    expect(offered.filter((entry) => entry.slot === "wallet").map((entry) => entry.id)).toEqual(["finewoven-wallet"]);
    expect(accessoriesFor("iphone-17-standard")).toEqual([]);
  });

  it("every look names a material its GLB has, and every image it asks for ships", () => {
    for (const accessory of ACCESSORIES) {
      const folder = new URL(accessory.folder, PUBLIC);
      const materials = glbMaterials(new URL(accessory.model, folder));
      for (const finish of accessory.finishes) {
        for (const name of lookNames(accessory, finish)) {
          expect(materials, `${accessory.id}/${finish.id} → ${name}`).toContain(name);
          const map = lookFor(accessory, finish, name)?.map;
          if (map) expect(existsSync(new URL(map, folder)), `${accessory.id} → ${map}`).toBe(true);
        }
      }
    }
  });

  it("a finish's own look wins over the accessory's shared physics, field by field", () => {
    const silicone = ACCESSORIES.find((entry) => entry.id === SILICONE.id);
    const finish = silicone?.finishes.find((entry) => entry.id === SILICONE.finish);
    if (!silicone || !finish) throw new Error("silicone case missing");
    const look = lookFor(silicone, finish, "Silicone");
    expect(look?.color).toBe(finish.looks.Silicone?.color);
    expect(look?.roughness).toBe(silicone.looks?.Silicone?.roughness);
  });

  it("one case at a time: a new case type replaces the old in the slot", () => {
    const one = withAccessory(defaultRecipe("iphone-18-pro"), "case", TECHWOVEN);
    const two = withAccessory(one, "case", SILICONE);
    expect(two.accessories).toEqual({ case: SILICONE });
  });

  it("the wallet stacks: it stays when the case changes or comes off", () => {
    const base = withAccessory(withAccessory(defaultRecipe("iphone-18-pro"), "case", TECHWOVEN), "wallet", WALLET);
    expect(base.accessories).toEqual({ case: TECHWOVEN, wallet: WALLET });
    expect(withAccessory(base, "case", SILICONE).accessories).toEqual({ case: SILICONE, wallet: WALLET });
    expect(withAccessory(base, "case", null).accessories).toEqual({ wallet: WALLET });
  });

  it("a case and a wallet survive a save and a restore", () => {
    const recipe = withAccessory(withAccessory(defaultRecipe("iphone-18-pro"), "case", SILICONE), "wallet", WALLET);
    const store = readStore(JSON.parse(JSON.stringify(saveIn(readStore(null), recipe))));
    expect(restoreRecipe(store, "iphone-18-pro").accessories).toEqual({ case: SILICONE, wallet: WALLET });
  });

  it("None takes the case off and leaves no empty accessories field", () => {
    const on = withAccessory(defaultRecipe("iphone-18-pro"), "case", TECHWOVEN);
    const off = withAccessory(on, "case", null);
    expect(off.accessories).toBeUndefined();
    expect(off.parts).toEqual(on.parts);
  });

  it("a stored accessory that does not fit, is in the wrong slot, or has no such finish is dropped", () => {
    const store = readStore({
      activeModel: "iphone-18-pro",
      recipes: {
        "iphone-18-pro": {
          ...defaultRecipe("iphone-18-pro"),
          accessories: {
            case: { id: SILICONE.id, finish: "chambrayBlue" },
            wallet: { id: TECHWOVEN.id, finish: TECHWOVEN.finish },
          },
        },
        "iphone-17-standard": {
          ...defaultRecipe("iphone-17-standard"),
          accessories: { case: TECHWOVEN, wallet: WALLET },
        },
      },
    });
    expect(restoreRecipe(store, "iphone-18-pro").accessories).toBeUndefined();
    expect(restoreRecipe(store, "iphone-17-standard").accessories).toBeUndefined();
  });
});

describe("baked vertex shading", () => {
  it("keeps a share of the bake, and always starts from the asset", () => {
    const geometry = new BufferGeometry();
    geometry.setAttribute("color", new BufferAttribute(new Float32Array([0.2, 0.6, 1, 0.2, 1, 1, 1, 1]), 4));
    softenVertexColours(geometry, 0.5);
    const colour = geometry.getAttribute("color");
    expect(colour.getX(0)).toBeCloseTo(0.6, 6);
    expect(colour.getZ(0)).toBeCloseTo(1, 6);
    // A second pass, with a different strength, is measured from the asset, not from the softened values.
    softenVertexColours(geometry, 1);
    expect(colour.getX(0)).toBeCloseTo(0.2, 6);
    softenVertexColours(geometry, 0);
    expect(colour.getX(0)).toBeCloseTo(1, 6);
    expect(colour.getY(1)).toBeCloseTo(1, 6);
  });
});
