// Outfit links: every outfit opens as it was made, links stay short, the
// codebook covers the catalogue, and a link this build cannot honour says so.

import { describe, expect, it } from "vitest";
import { ACCESSORIES, MODELS } from "../../src/model/catalog.ts";
import { accessoriesFor, defaultViewFor, modelSpec, viewsFor } from "../../src/model/models.ts";
import {
  CODEBOOK_V1,
  decodeOutfit,
  encodeOutfit,
  type Outfit,
  outfitFromSearch,
  outfitLink,
  sameOutfit,
} from "../../src/model/outfit.ts";
import { defaultRecipe, type Recipe, withAccessory } from "../../src/model/recipe.ts";

const fullOutfit = (): Outfit => {
  let recipe: Recipe = {
    ...defaultRecipe("iphone-18-pro"),
    parts: {
      frame: "burgundy18Pro",
      backGlass: "glacier18Pro",
      volumeUp: "black18Pro",
      volumeDown: "silver18Pro",
      actionButton: "burgundy18Pro",
      cameraControl: "glacier18Pro",
      sideButton: "black18Pro",
      usbC: "silver18Pro",
    },
  };
  recipe = withAccessory(recipe, "case", { id: "silicone-case-18-pro", finish: "crispBlue" });
  recipe = withAccessory(recipe, "wallet", { id: "finewoven-wallet", finish: "navy" });
  return { recipe, view: "03-rear-hero" };
};

describe("round trips", () => {
  it("a full iPhone 18 Pro outfit opens exactly as made, in 17 characters", () => {
    const outfit = fullOutfit();
    const code = encodeOutfit(outfit);
    expect(code).toHaveLength(17);
    expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
    const back = decodeOutfit(code);
    expect(back.issues).toEqual([]);
    expect(sameOutfit(back.recipe, outfit.recipe)).toBe(true);
    expect(back.recipe.accessories).toEqual(outfit.recipe.accessories);
    expect(back.view).toBe("03-rear-hero");
  });

  it("every device, every finish on every part, every view and pose round-trips", () => {
    for (const spec of MODELS) {
      const poses = spec.poses?.map((pose) => pose.id) ?? [undefined];
      for (const pose of poses) {
        for (const [index, color] of spec.colors.entries()) {
          const parts = Object.fromEntries(
            spec.parts.map((part, at) => [part.id, spec.colors[(index + at) % spec.colors.length]?.id ?? color.id]),
          );
          const base = defaultRecipe(spec.id, pose);
          const recipe: Recipe = { ...base, parts, ...(spec.motion ? { fold: 0.37 } : {}) };
          for (const view of viewsFor(spec, pose ?? "closed")) {
            const back = decodeOutfit(encodeOutfit({ recipe, view: view.name }));
            expect(back.issues, `${spec.id} ${pose} ${view.name}`).toEqual([]);
            expect(back.recipe.parts).toEqual(parts);
            expect(back.recipe.pose).toBe(recipe.pose);
            expect(back.view).toBe(view.name);
            if (spec.motion) expect(back.recipe.fold).toBeCloseTo(0.37, 3);
          }
        }
      }
    }
  });

  it("every accessory finish round-trips, alone and stacked", () => {
    const wallet = ACCESSORIES.find((entry) => entry.slot === "wallet");
    for (const accessory of ACCESSORIES.filter((entry) => entry.slot === "case")) {
      for (const finish of accessory.finishes) {
        let recipe = withAccessory(defaultRecipe("iphone-18-pro"), "case", { id: accessory.id, finish: finish.id });
        expect(decodeOutfit(encodeOutfit({ recipe, view: "02-back" })).recipe.accessories).toEqual(recipe.accessories);
        for (const walletFinish of wallet?.finishes ?? []) {
          recipe = withAccessory(recipe, "wallet", { id: wallet?.id ?? "", finish: walletFinish.id });
          const back = decodeOutfit(encodeOutfit({ recipe, view: "02-back" }));
          expect(back.issues).toEqual([]);
          expect(back.recipe.accessories).toEqual(recipe.accessories);
        }
      }
    }
  });

  it("a bare device stays bare", () => {
    const back = decodeOutfit(encodeOutfit({ recipe: defaultRecipe("iphone-18-pro"), view: "02-back" }));
    expect(back.recipe.accessories).toBeUndefined();
  });
});

describe("the codebook", () => {
  it("names every device, pose, part, finish and view of the catalogue", () => {
    for (const spec of MODELS) {
      const book = CODEBOOK_V1.models.find((entry) => entry.id === spec.id);
      expect(book, `${spec.id} is missing from the codebook: append it`).toBeDefined();
      if (!book) continue;
      for (const part of spec.parts) expect(book.parts).toContain(part.id);
      for (const color of spec.colors) expect(book.finishes).toContain(color.id);
      for (const pose of spec.poses ?? []) expect(book.poses).toContain(pose.id);
      for (const pose of spec.poses?.map((entry) => entry.id) ?? ["closed"]) {
        for (const view of viewsFor(spec, pose)) expect(book.views).toContain(view.name);
      }
    }
  });

  it("names every accessory and finish, in its slot", () => {
    for (const accessory of ACCESSORIES) {
      const slot = CODEBOOK_V1.slots.find((entry) => entry.slot === accessory.slot);
      const entry = slot?.accessories.find((candidate) => candidate.id === accessory.id);
      expect(entry, `${accessory.id} is missing from the codebook: append it`).toBeDefined();
      for (const finish of accessory.finishes) expect(entry?.finishes).toContain(finish.id);
    }
  });

  it("every list fits one character (63 entries at most)", () => {
    const lists = [
      CODEBOOK_V1.models,
      ...CODEBOOK_V1.models.flatMap((model) => [model.poses, model.parts, model.finishes, model.views]),
      ...CODEBOOK_V1.slots.flatMap((slot) => [slot.accessories, ...slot.accessories.map((entry) => entry.finishes)]),
    ];
    for (const list of lists) expect(list.length).toBeLessThan(64);
  });

  it("version 1 links made today keep their meaning (frozen codes)", () => {
    // Written once from this build. If one of these changes, the codebook was
    // reordered or trimmed and every link already shared now opens wrong.
    expect(encodeOutfit(fullOutfit())).toBe(FROZEN_FULL);
    expect(encodeOutfit({ recipe: defaultRecipe("iphone-17-standard"), view: "02-back" })).toBe(FROZEN_DEFAULT);
    const opened = decodeOutfit(FROZEN_FULL);
    expect(opened.issues).toEqual([]);
    expect(sameOutfit(opened.recipe, fullOutfit().recipe)).toBe(true);
  });
});

const FROZEN_FULL = "1BADCDEBCDEBCEBGa";
const FROZEN_DEFAULT = "1DACBFCDEBFCDAAb";

describe("links this build cannot honour", () => {
  it("an unknown version opens the default device and says why", () => {
    const back = decodeOutfit(`2${encodeOutfit(fullOutfit()).slice(1)}`);
    expect(back.issues).toEqual(["version"]);
    expect(back.recipe.model).toBe(defaultRecipe().model);
  });

  it("a truncated, edited or garbage code is called damaged, never thrown", () => {
    const code = encodeOutfit(fullOutfit());
    for (const bad of [code.slice(0, -2), `${code.slice(0, 5)}Z${code.slice(6)}`, "1", "1!!!!", `${code}A`, ""]) {
      const back = decodeOutfit(bad);
      expect(back.issues, bad).toEqual(["damaged"]);
      expect(back.recipe.model).toBe(defaultRecipe().model);
    }
  });

  it("a finish, view or accessory index this build does not have falls back and is named", () => {
    const good = encodeOutfit(fullOutfit()).slice(0, -1);
    const swap = (at: number, char: string) => withCheck(`${good.slice(0, at)}${char}${good.slice(at + 1)}`);
    // [0]=version [1]=model [2]=pose [3]=view [4..11]=parts [12,13]=case [14,15]=wallet
    const finish = decodeOutfit(swap(4, "z"));
    expect(finish.issues).toEqual(["parts"]);
    expect(finish.recipe.parts.frame).toBe(defaultRecipe("iphone-18-pro").parts.frame);
    expect(finish.recipe.parts.backGlass).toBe("glacier18Pro");

    const view = decodeOutfit(swap(3, "z"));
    expect(view.issues).toEqual(["view"]);
    expect(view.view).toBe(defaultViewFor(modelSpec("iphone-18-pro"), "closed"));

    const kase = decodeOutfit(swap(12, "z"));
    expect(kase.issues).toEqual(["accessories"]);
    expect(kase.recipe.accessories?.case).toBeUndefined();
    expect(kase.recipe.accessories?.wallet).toEqual({ id: "finewoven-wallet", finish: "navy" });

    expect(decodeOutfit(swap(1, "z")).issues).toEqual(["model"]);
  });

  it("an accessory on a device it does not fit is dropped and named", () => {
    // Today only the 18 Pro takes accessories; a case on the iPhone 17 is what
    // a removed `fits` entry would leave behind in an old link.
    expect(accessoriesFor("iphone-17-standard")).toEqual([]);
    const bare = encodeOutfit({ recipe: defaultRecipe("iphone-17-standard"), view: "02-back" }).slice(0, -1);
    // The last two characters are the empty case and wallet slots: put a TechWoven Burgundy case on.
    const back = decodeOutfit(withCheck(`${bare.slice(0, -2)}BBA`));
    expect(back.issues).toEqual(["accessories"]);
    expect(back.recipe.accessories).toBeUndefined();
    expect(back.recipe.model).toBe("iphone-17-standard");
  });
});

/** A hand-built code body with the one check character that makes it valid. */
function withCheck(body: string): string {
  for (const char of "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_") {
    if (!decodeOutfit(`${body}${char}`).issues.includes("damaged")) return `${body}${char}`;
  }
  throw new Error(`no check character makes ${body} valid`);
}

describe("links", () => {
  it("inside the desk the link is the desk's launch link; on its own page, the page itself", () => {
    expect(
      outfitLink("1ABC", {
        origin: "https://system6.aaronlau.me",
        pathname: "/apps/cmf-studio/index.html",
        inDesk: true,
      }),
    ).toBe("https://system6.aaronlau.me/?launch=cmf-studio&outfit=1ABC");
    expect(outfitLink("1ABC", { origin: "http://127.0.0.1:4319", pathname: "/", inDesk: false })).toBe(
      "http://127.0.0.1:4319/?outfit=1ABC",
    );
  });

  it("a full outfit link stays short enough for chat apps", () => {
    const link = outfitLink(encodeOutfit(fullOutfit()), {
      origin: "https://system6.aaronlau.me",
      pathname: "/",
      inDesk: true,
    });
    expect(link.length).toBeLessThanOrEqual(80);
  });

  it("reads the code from a query string", () => {
    expect(outfitFromSearch("?launch=cmf-studio&outfit=1ABC")).toBe("1ABC");
    expect(outfitFromSearch("?lang=en")).toBe("");
  });
});
