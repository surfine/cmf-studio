// Apple's colours from the model's own Color variant set: the recipe the tooling extracts, applied per part.

import { readFileSync } from "node:fs";
import { Box3, BoxGeometry, Color, Group, Mesh, MeshPhysicalMaterial } from "three";
import { zipSync } from "three/addons/libs/fflate.module.js";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM tooling script, no declarations
import { parsePrims, readMaterials } from "../../../../tooling/cmf-color-recipe.mjs";
import { modelSpec } from "../../src/model/models.ts";
import { applyColorRecipe, type ColorRecipe, RecipeColours } from "../../src/render/color-recipe.ts";
import { applyFinishes, prepareLiveMaterials } from "../../src/render/materials.ts";

const pro18 = modelSpec("iphone-18-pro");
const recipe = JSON.parse(
  readFileSync(new URL("../../public/assets/iphone-18-pro.colors.json", import.meta.url), "utf8"),
) as ColorRecipe;
const emptyUsdz = zipSync({}).buffer as ArrayBuffer;

describe("Apple's colour recipe", () => {
  it("maps every finish of the 18 Pro to one of Apple's variants in the recipe", () => {
    const variants = Object.keys(Object.values(recipe.materials)[0]?.colours ?? {});
    for (const colour of pro18.colors) expect(variants).toContain(pro18.colorRecipe?.variants[colour.id]);
  });

  it("paints a part's meshes with Apple's values for that part's finish, not a tint, and leaves other parts alone", () => {
    // The frame material (buttons, rings, the frame) and the logo, under two different finishes.
    const frameMaterial = Object.entries(recipe.materials).find(([, entry]) =>
      entry.meshes.includes("PiNlHXRokKeMMue"),
    );
    if (!frameMaterial) throw new Error("the side button lost its material in the recipe");
    const model = new Group().add(
      new Mesh(new BoxGeometry(), new MeshPhysicalMaterial({ name: "button" })),
      new Mesh(new BoxGeometry(), new MeshPhysicalMaterial({ name: "logo" })),
    );
    const [button, logo] = model.children as Mesh[];
    if (!button || !logo) throw new Error("meshes missing");
    button.name = "PiNlHXRokKeMMue";
    logo.name = "OJBuOCGZCRKIKuX";
    const colours = new RecipeColours(recipe, emptyUsdz);
    const parts = { sideButton: "burgundy18Pro", frame: "glacier18Pro", backGlass: "black18Pro" };
    prepareLiveMaterials(model, new Box3().setFromObject(model), pro18, parts, new Set(colours.byMesh.keys()));
    applyFinishes(model, pro18, parts);
    applyColorRecipe(model, pro18, parts, colours, () => {});
    const burgundy = frameMaterial[1].colours.Burgundy;
    if (!burgundy) throw new Error("no Burgundy variant for the frame");
    const material = button.material as MeshPhysicalMaterial;
    const [r, g, b] = burgundy.diffuseColor as number[];
    expect(material.color.equals(new Color().setRGB(r ?? 0, g ?? 0, b ?? 0))).toBe(true);
    expect(material.metalness).toBe(burgundy.metallic);
    // The logo is in no paintable part, so it takes the frame's finish (Glacier): Apple's values, not a swatch hex.
    const logoValues = Object.values(recipe.materials).find((entry) => entry.meshes.includes("OJBuOCGZCRKIKuX"))
      ?.colours.Glacier;
    expect((logo.material as MeshPhysicalMaterial).roughness).toBe(logoValues?.roughness);
  });

  it("the tooling reads mesh bindings and surface inputs, including the texture wired into a colour", () => {
    const text = `def Xform "Root"
{
    def Xform "Phone"
    {
        def Mesh "Body"
        {
            dictionary customData = {
                int a = 1
            }
            rel material:binding = </Root/Phone/Looks/Paint>
        }
        def Scope "Looks"
        {
            def Material "Paint"
            {
                def Shader "Surface"
                {
                    uniform token info:id = "UsdPreviewSurface"
                    color3f inputs:diffuseColor.connect = </Root/Phone/Looks/Paint/Tex.outputs:rgb>
                    float inputs:metallic = 0.7
                }
                def Shader "Tex"
                {
                    uniform token info:id = "UsdUVTexture"
                    asset inputs:file = @/pkg/tex/red.png@
                }
            }
        }
    }
}`;
    const read = readMaterials(parsePrims(text), "Phone", "/pkg");
    expect(read.bindings).toEqual({ Body: "Paint" });
    expect(read.materials.Paint).toEqual({ diffuseColorMap: "tex/red.png", metallic: 0.7 });
  });
});
