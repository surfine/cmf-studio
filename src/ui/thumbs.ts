// Where the configurator's thumbnails live. They are stills of the studio's own
// renderer (scripts/render-thumbnails.mjs), one per choice a strip offers;
// accessories are pictured on the device in the finish it is shown in.

import type { AccessorySlot, ModelSpec, PartColors } from "../model/catalog.ts";
import { defaultPartsFor } from "../model/models.ts";
import { matchingPresetId } from "../model/recipe.ts";

/** The camera view each device's thumbnails are taken from: where its finish reads. */
export const THUMB_VIEW: Readonly<Record<string, string>> = {
  "iphone-duo": "half",
  "macbook-neo": "04-hero-back",
};

export type Thumb =
  | { readonly kind: "finish"; readonly model: string; readonly preset: string }
  | {
      readonly kind: AccessorySlot;
      readonly model: string;
      /** The device finish the accessory is pictured on. */
      readonly preset: string;
      readonly accessory: string;
      readonly finish: string;
    };

/** The thumbnail's path under the page's base, e.g. "assets/thumbs/iphone-18-pro/silver18Pro.webp". */
export function thumbPath(thumb: Thumb): string {
  const base = `assets/thumbs/${thumb.model}`;
  if (thumb.kind === "finish") return `${base}/${thumb.preset}.webp`;
  return `${base}/${thumb.preset}/${thumb.accessory}-${thumb.finish}.webp`;
}

/**
 * The device finish the strips picture accessories on: the matching preset, else
 * the preset named after the back glass's finish, else the device's first.
 */
export function shownPreset(spec: ModelSpec, parts: PartColors): string {
  const match = matchingPresetId(spec, parts);
  if (match) return match;
  const back = parts.backGlass;
  if (back && spec.presets[back]) return back;
  return Object.keys(spec.presets)[0] ?? "";
}

/** The preset a device opens in: its picture in the device sheet. */
export function openingPreset(spec: ModelSpec): string {
  return shownPreset(spec, defaultPartsFor(spec));
}
