// Apple's own colours. An Apple AR asset carries every colour of the device as a "Color" variant set: per material,
// UsdPreviewSurface values (base colour, metallic, roughness) and the textures wired into them. The shipped model is
// one variant flattened (tooling/cmf-prepare-model.mjs); tooling/cmf-color-recipe.mjs writes the rest as
// <model>.colors.json. Applying a colour sets exactly what Apple authored for it, with the textures read from the
// same .usdz (it packages every colour's images), instead of tinting one colour's materials with a swatch.

import type { Material, MeshStandardMaterial, Object3D, Texture } from "three";
import { unzipSync } from "three/addons/libs/fflate.module.js";
import type { ModelSpec, PartColors } from "../model/catalog.ts";
import { finishFor } from "../model/models.ts";

type Value = number | number[] | string | null;

export interface ColorRecipe {
  /** material name -> the meshes bound to it and, per Apple colour variant, the inputs that differ. */
  readonly materials: Readonly<
    Record<
      string,
      { readonly meshes: readonly string[]; readonly colours: Readonly<Record<string, Record<string, Value>>> }
    >
  >;
}

/** A loaded recipe with the package's images, decoded on first use. */
export class RecipeColours {
  readonly #files: Record<string, Uint8Array>;
  readonly #textures = new Map<string, Promise<HTMLImageElement>>();
  readonly recipe: ColorRecipe;
  /** mesh name -> material name in the recipe */
  readonly byMesh = new Map<string, string>();

  constructor(recipe: ColorRecipe, usdz: ArrayBuffer) {
    this.recipe = recipe;
    for (const [material, entry] of Object.entries(recipe.materials)) {
      for (const mesh of entry.meshes) this.byMesh.set(mesh, material);
    }
    const wanted = new Set<string>();
    for (const entry of Object.values(recipe.materials)) {
      for (const inputs of Object.values(entry.colours)) {
        for (const [key, value] of Object.entries(inputs))
          if (key.endsWith("Map") && typeof value === "string") wanted.add(value);
      }
    }
    this.#files = unzipSync(new Uint8Array(usdz), { filter: (file) => wanted.has(file.name) });
  }

  /** An image of the package, decoded as the USD loader decodes its own (an <img>, so the slot's flipY applies). */
  image(file: string): Promise<HTMLImageElement> | null {
    const bytes = this.#files[file];
    if (!bytes) return null;
    let pending = this.#textures.get(file);
    if (!pending) {
      const type = file.endsWith(".png") ? "image/png" : "image/jpeg";
      const image = new Image();
      image.src = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
      pending = image.decode().then(() => image);
      this.#textures.set(file, pending);
    }
    return pending;
  }
}

export async function loadColorRecipe(url: string, usdz: ArrayBuffer): Promise<RecipeColours> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`colour recipe ${url}: ${response.status}`);
  return new RecipeColours((await response.json()) as ColorRecipe, usdz);
}

function isStandard(material: Material): material is MeshStandardMaterial {
  return "color" in material && "metalness" in material;
}

/**
 * Puts an image into a material's texture slot, keeping that slot's sampling (UV channel, wrap, colour space, flip).
 * The slot's texture is the material's own copy, so a texture shared with another material is never changed.
 */
function swapImage(material: MeshStandardMaterial, slot: "map" | "emissiveMap", image: HTMLImageElement): boolean {
  const current = material[slot];
  if (!current || current.image === image) return false;
  if (!material.userData.cmfOwnSlots) material.userData.cmfOwnSlots = {};
  const own = material.userData.cmfOwnSlots;
  let texture: Texture = current;
  if (!own[slot]) {
    texture = current.clone();
    own[slot] = true;
    material[slot] = texture;
  }
  texture.image = image;
  texture.needsUpdate = true;
  return true;
}

/**
 * Applies Apple's colour variant of each part's chosen finish to every mesh the recipe names. A mesh in no
 * paintable part (flash, display) takes the frame's finish. Images arrive after decoding; `redraw` repaints then.
 */
export function applyColorRecipe(
  model: Object3D,
  spec: ModelSpec,
  parts: PartColors,
  colours: RecipeColours,
  redraw: () => void,
): number {
  const variants = spec.colorRecipe?.variants ?? {};
  let changed = 0;
  model.traverse((object) => {
    const name = object.name;
    const recipeMaterial = colours.byMesh.get(name);
    if (!recipeMaterial) return;
    const materials = ((object as { material?: Material | Material[] }).material ?? []) as Material | Material[];
    for (const material of Array.isArray(materials) ? materials : [materials]) {
      if (!isStandard(material)) continue;
      const tagged = material.userData?.cmfPart;
      const part = typeof tagged === "string" && tagged ? tagged : "frame";
      const variant = variants[finishFor(spec, parts[part] ?? parts.frame).id];
      const inputs = variant ? colours.recipe.materials[recipeMaterial]?.colours[variant] : undefined;
      if (!inputs) continue;
      const colour = inputs.diffuseColor;
      if (Array.isArray(colour) && colour.length === 3 && !("diffuseColorMap" in inputs))
        material.color.setRGB(colour[0] ?? 0, colour[1] ?? 0, colour[2] ?? 0);
      if (typeof inputs.metallic === "number") material.metalness = inputs.metallic;
      if (typeof inputs.roughness === "number") material.roughness = inputs.roughness;
      for (const [key, slot] of [
        ["diffuseColorMap", "map"],
        ["emissiveColorMap", "emissiveMap"],
      ] as const) {
        const file = inputs[key];
        const pending = typeof file === "string" ? colours.image(file) : null;
        void pending?.then((image) => {
          if (swapImage(material, slot, image)) redraw();
        });
      }
      material.userData.cmfRecipeVariant = variant;
      material.needsUpdate = true;
      changed += 1;
    }
  });
  return changed;
}
