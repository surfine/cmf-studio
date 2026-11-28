// The outfit's names in the Store's register: product, its colour (or the
// mix), and what it wears. Pure, so the card, the share sheet and the share
// service's link preview all say the same thing.

import type { ModelSpec } from "../model/catalog.ts";
import { accessorySpec, finishFor } from "../model/models.ts";
import { matchingPresetId, type Recipe } from "../model/recipe.ts";
import type { StringKey } from "../strings/index.ts";

export type Translate = (key: StringKey, values?: Record<string, string | number>) => string;

export interface CardText {
  /** The window's title: "My Outfit". */
  readonly title: string;
  /** The device's product name. */
  readonly product: string;
  /** The device's colour, or the mix of colours. */
  readonly finish: string;
  /** One line per accessory: "Silicone Case with MagSafe — Crisp Blue". */
  readonly accessories: readonly string[];
  /** Small print at the foot: where it was made. */
  readonly footer: string;
}

/** The card's names: product, its colour (or the mix), and what it wears. */
export function cardText(t: Translate, spec: ModelSpec, recipe: Recipe): CardText {
  const finishes = [...new Set(spec.parts.map((part) => finishFor(spec, recipe.parts[part.id]).id))];
  const preset = matchingPresetId(spec, recipe.parts);
  const presetKey = preset ? spec.presetLabelKeys[preset] : undefined;
  const label = (id: string) => t(finishFor(spec, id).labelKey);
  const finish =
    finishes.length === 1
      ? label(finishes[0] ?? "")
      : presetKey
        ? t(presetKey)
        : t("cmf_card_mix", { names: finishes.map(label).join(" / ") });
  const accessories: string[] = [];
  for (const slot of ["case", "wallet"] as const) {
    const choice = recipe.accessories?.[slot];
    const accessory = choice ? accessorySpec(choice.id) : undefined;
    const chosen = accessory?.finishes.find((entry) => entry.id === choice?.finish);
    if (accessory && chosen) {
      accessories.push(t("cmf_card_case_line", { accessory: t(accessory.labelKey), finish: t(chosen.labelKey) }));
    }
  }
  return { title: t("cmf_card_title"), product: t(spec.labelKey), finish, accessories, footer: t("cmf_card_footer") };
}
