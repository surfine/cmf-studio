// The desk's twelve appearances an outfit card can be dressed in, by the ids
// the desk's theme registry gives them. Pure: the share service checks a
// posted card style against this list, so it is staged beside the Functions.

export const CARD_APPEARANCE_IDS = [
  "classic",
  "system-7",
  "platinum",
  "drawing-board",
  "aqua",
  "tiger",
  "snow-leopard",
  "lion",
  "yosemite",
  "big-sur",
  "liquid-glass",
  "nextstep",
] as const;

export type CardAppearanceId = (typeof CARD_APPEARANCE_IDS)[number];

export const DEFAULT_CARD_APPEARANCE: CardAppearanceId = "classic";

/** A desk appearance id as a card style; the desk's older "system-6" and anything unknown are System 6. */
export function cardAppearanceId(id: unknown): CardAppearanceId {
  const text = String(id ?? "");
  return (CARD_APPEARANCE_IDS as readonly string[]).includes(text)
    ? (text as CardAppearanceId)
    : DEFAULT_CARD_APPEARANCE;
}

/** Whether a posted card style is one of the twelve. */
export function isCardAppearanceId(id: unknown): id is CardAppearanceId {
  return (CARD_APPEARANCE_IDS as readonly string[]).includes(String(id ?? ""));
}
