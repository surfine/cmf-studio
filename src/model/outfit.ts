// An outfit link: the whole recipe and the camera view in a few URL-safe
// characters, so a friend opens exactly what was made. Pure: no DOM.
//
// Encoding: one base64url character per choice, each an index into the frozen
// codebook below (never into the catalogue, whose order may change), plus a
// version character in front and a check character at the end. A full iPhone
// 18 Pro outfit is 17 characters; base64url never needs escaping, so chat apps
// keep the link whole.
//
// The codebook is append-only. A new device, finish, view or accessory goes on
// the end of its list; nothing is removed or reordered, or old links would
// open as something else. tests/unit/outfit.test.ts holds it to the catalogue.

import { clampProgress } from "../motion/hinge.ts";
import type { AccessorySlot } from "./catalog.ts";
import { accessoriesFor, activePose, canonicalModelId, defaultViewFor, modelSpec, viewsFor } from "./models.ts";
import { type AccessoryChoice, defaultRecipe, type Recipe, restoreRecipe } from "./recipe.ts";

export const OUTFIT_VERSION = "1";
/** The query parameter an outfit travels in, on the desk and on the app's own page. */
export const OUTFIT_PARAM = "outfit";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const FOLD_STEPS = 4095;

interface CodebookModel {
  readonly id: string;
  readonly poses: readonly string[];
  readonly parts: readonly string[];
  readonly finishes: readonly string[];
  readonly views: readonly string[];
}

interface CodebookAccessory {
  readonly id: string;
  readonly finishes: readonly string[];
}

/** Version 1's lists, frozen 2026-11-28 from the catalogue. Append only. */
export const CODEBOOK_V1: {
  readonly models: readonly CodebookModel[];
  readonly slots: readonly { readonly slot: AccessorySlot; readonly accessories: readonly CodebookAccessory[] }[];
} = {
  models: [
    {
      id: "iphone-18-pro",
      poses: [],
      parts: ["frame", "backGlass", "volumeUp", "volumeDown", "actionButton", "cameraControl", "sideButton", "usbC"],
      finishes: ["silver18Pro", "burgundy18Pro", "glacier18Pro", "black18Pro"],
      views: [
        "01-front",
        "02-back",
        "03-rear-hero",
        "04-front-hero",
        "05-buttons-side",
        "06-control-side",
        "07-camera-close",
        "08-bottom-usb",
        "09-top-edge",
      ],
    },
    {
      id: "iphone-duo",
      poses: ["closed", "half", "open"],
      parts: ["frame", "hinge", "backGlass", "cameraPlateau", "sideButton"],
      finishes: ["starWhiteDuo", "nightSkyDuo"],
      views: ["front", "back", "left", "right"],
    },
    {
      id: "iphone-17-standard",
      poses: [],
      parts: [
        "frame",
        "backGlass",
        "volumeUp",
        "volumeDown",
        "actionButton",
        "cameraControl",
        "sideButton",
        "simTray",
        "usbC",
      ],
      finishes: ["black17", "lavender17", "mistBlue17", "sage17", "white17"],
      views: [
        "01-front",
        "02-back",
        "03-rear-hero",
        "04-front-hero",
        "05-buttons-side",
        "06-control-side",
        "07-camera-close",
        "08-bottom-usb",
        "09-top-edge",
      ],
    },
    {
      id: "iphone-17-pro",
      poses: ["pro", "pro-max"],
      parts: ["frame", "backGlass", "volumeUp", "volumeDown", "actionButton", "cameraControl", "sideButton", "usbC"],
      finishes: ["cosmicOrange17Pro", "deepBlue17Pro", "silver17Pro"],
      views: [
        "01-front",
        "02-back",
        "03-rear-hero",
        "04-front-hero",
        "05-buttons-side",
        "06-control-side",
        "07-camera-close",
        "08-bottom-usb",
        "09-top-edge",
      ],
    },
    {
      id: "iphone-air",
      poses: [],
      parts: ["frame", "backGlass", "volumeUp", "volumeDown", "actionButton", "cameraControl", "sideButton", "usbC"],
      finishes: ["spaceBlackAir", "cloudWhiteAir", "lightGoldAir", "skyBlueAir"],
      views: [
        "01-front",
        "02-back",
        "03-rear-hero",
        "04-front-hero",
        "05-buttons-side",
        "06-control-side",
        "07-camera-close",
        "08-bottom-usb",
        "09-top-edge",
      ],
    },
    {
      id: "iphone-17e",
      poses: [],
      parts: ["frame", "backGlass", "volumeUp", "volumeDown", "actionButton", "sideButton", "usbC"],
      finishes: ["black17e", "white17e", "softPink17e"],
      views: [
        "01-front",
        "02-back",
        "03-rear-hero",
        "04-front-hero",
        "05-buttons-side",
        "06-control-side",
        "07-camera-close",
        "08-bottom-usb",
        "09-top-edge",
      ],
    },
    {
      id: "macbook-neo",
      poses: ["closed", "half", "open"],
      parts: ["lid", "topCase", "bottomCase", "keycaps", "trackpad", "usbC"],
      finishes: ["silverNeo", "blushNeo", "citrusNeo", "indigoNeo"],
      views: [
        "motion",
        "01-screen",
        "02-deck-top",
        "03-hero-open",
        "04-hero-back",
        "05-side-left",
        "06-side-right",
        "07-keyboard-close",
        "08-hinge-close",
        "09-ports-close",
      ],
    },
  ],
  slots: [
    {
      slot: "case",
      accessories: [
        { id: "techwoven-case-18-pro", finishes: ["burgundy", "mulberry", "olive", "taupe", "chambrayBlue", "black"] },
        { id: "silicone-case-18-pro", finishes: ["magenta", "burgundy", "olive", "crispBlue", "navyBlue", "black"] },
        { id: "clear-case-18-pro", finishes: ["clear"] },
      ],
    },
    {
      slot: "wallet",
      accessories: [
        { id: "finewoven-wallet", finishes: ["magenta", "burgundy", "wildflowerBlue", "darkOlive", "black", "navy"] },
      ],
    },
  ],
};

/** What an outfit link carries besides the recipe. */
export interface Outfit {
  readonly recipe: Recipe;
  /** The named camera view the maker was on. */
  readonly view: string;
}

/** Why an opened link does not show everything it named. */
export type OutfitIssue = "version" | "damaged" | "model" | "pose" | "view" | "parts" | "accessories";

export interface DecodedOutfit extends Outfit {
  /** Empty when the link opened exactly as made. */
  readonly issues: readonly OutfitIssue[];
}

const digit = (value: number): string => {
  const char = ALPHABET[value];
  if (char === undefined) throw new RangeError(`outfit value ${value} does not fit one character`);
  return char;
};

/** One choice: 0 for "none / default", else its 1-based place in the list. */
const slotOf = (list: readonly string[], id: string | undefined): number => (id ? list.indexOf(id) + 1 : 0);

function checkChar(body: string): string {
  let sum = 0;
  for (let i = 0; i < body.length; i += 1) sum = (sum * 31 + ALPHABET.indexOf(body[i] ?? "A") + i) % 64;
  return digit(sum);
}

/** The outfit as a link code. Anything not in the codebook is written as its default. */
export function encodeOutfit(outfit: Outfit): string {
  const { recipe } = outfit;
  const spec = modelSpec(recipe.model);
  const modelIndex = CODEBOOK_V1.models.findIndex((entry) => entry.id === spec.id);
  const book = CODEBOOK_V1.models[modelIndex];
  if (!book) throw new Error(`${spec.id} is not in the outfit codebook`);
  let body = OUTFIT_VERSION + digit(modelIndex + 1);
  body += digit(spec.poses ? Math.max(0, slotOf(book.poses, activePose(spec, recipe.pose))) : 0);
  body += digit(Math.max(0, slotOf(book.views, outfit.view)));
  if (spec.motion) {
    const fold = Math.round(clampProgress(recipe.fold) * FOLD_STEPS);
    body += digit(fold >> 6) + digit(fold & 63);
  }
  for (const part of book.parts) body += digit(Math.max(0, slotOf(book.finishes, recipe.parts[part])));
  for (const { slot, accessories } of CODEBOOK_V1.slots) {
    const choice = recipe.accessories?.[slot];
    const type = choice ? accessories.findIndex((entry) => entry.id === choice.id) : -1;
    const entry = accessories[type];
    body += digit(type + 1);
    if (entry) body += digit(Math.max(0, slotOf(entry.finishes, choice?.finish)));
  }
  return body + checkChar(body);
}

function fallback(issue: OutfitIssue): DecodedOutfit {
  const recipe = defaultRecipe();
  const spec = modelSpec(recipe.model);
  return { recipe, view: defaultViewFor(spec, activePose(spec, recipe.pose)), issues: [issue] };
}

const sameAccessory = (a: AccessoryChoice | undefined, b: AccessoryChoice | undefined): boolean =>
  a?.id === b?.id && a?.finish === b?.finish;

/**
 * The outfit a link code names. Never throws: an unknown version or a damaged
 * code opens the default device, and a choice this build does not have falls
 * back the way a stale saved recipe does. `issues` says which, so the studio
 * can tell the visitor instead of quietly showing something else.
 */
export function decodeOutfit(code: string): DecodedOutfit {
  const text = String(code ?? "").trim();
  if (text[0] !== OUTFIT_VERSION) return fallback(text ? "version" : "damaged");
  const body = text.slice(0, -1);
  if (text.length < 4 || checkChar(body) !== text.at(-1) || [...text].some((char) => !ALPHABET.includes(char))) {
    return fallback("damaged");
  }
  let at = 1;
  const next = (): number => {
    const value = ALPHABET.indexOf(body[at] ?? "");
    at += 1;
    return value;
  };
  const issues = new Set<OutfitIssue>();
  const book = CODEBOOK_V1.models[next() - 1];
  if (!book) return fallback("model");
  const spec = modelSpec(book.id);
  if (spec.id !== canonicalModelId(book.id)) return fallback("model");
  const poseIndex = next();
  const viewIndex = next();
  const pose = poseIndex ? book.poses[poseIndex - 1] : undefined;
  if (poseIndex && !pose) issues.add("pose");
  let fold: number | undefined;
  if (spec.motion) {
    const high = next();
    const low = next();
    fold = ((high << 6) | low) / FOLD_STEPS;
  }
  const parts: Record<string, string> = {};
  for (const part of book.parts) {
    const index = next();
    const finish = index ? book.finishes[index - 1] : undefined;
    if (index && !finish) issues.add("parts");
    if (finish) parts[part] = finish;
  }
  const accessories: Partial<Record<AccessorySlot, AccessoryChoice>> = {};
  for (const { slot, accessories: list } of CODEBOOK_V1.slots) {
    const type = next();
    if (type <= 0) continue;
    const entry = list[type - 1];
    const finishIndex = next();
    const finish = entry?.finishes[finishIndex - 1];
    if (entry && finish) accessories[slot] = { id: entry.id, finish };
    else issues.add("accessories");
  }
  if (at !== body.length) return fallback("damaged");

  // The same cleaning a saved recipe gets: what this build lacks falls back.
  const raw = {
    model: spec.id,
    ...(pose ? { pose } : {}),
    ...(fold === undefined ? {} : { fold }),
    parts,
    accessories,
  };
  const recipe = restoreRecipe({ activeModel: spec.id, recipes: { [spec.id]: raw } }, spec.id);
  if (pose && recipe.pose !== pose && !spec.motion) issues.add("pose");
  if (book.parts.some((part) => parts[part] && recipe.parts[part] !== parts[part])) issues.add("parts");
  const fits = new Set(accessoriesFor(spec.id).map((entry) => entry.id));
  for (const slot of Object.keys(accessories) as AccessorySlot[]) {
    if (!fits.has(accessories[slot]?.id ?? "") || !sameAccessory(recipe.accessories?.[slot], accessories[slot])) {
      issues.add("accessories");
    }
  }
  const wanted = viewIndex ? book.views[viewIndex - 1] : undefined;
  const views = viewsFor(spec, activePose(spec, recipe.pose));
  const view =
    wanted && views.some((entry) => entry.name === wanted)
      ? wanted
      : defaultViewFor(spec, activePose(spec, recipe.pose));
  if (viewIndex && view !== wanted) issues.add("view");
  return { recipe, view, issues: [...issues] };
}

/** Whether two recipes dress the device the same way (names aside). */
export function sameOutfit(a: Recipe, b: Recipe): boolean {
  if (a.model !== b.model || (a.pose ?? "") !== (b.pose ?? "")) return false;
  if (Math.abs(clampProgress(a.fold) - clampProgress(b.fold)) > 1 / FOLD_STEPS) return false;
  const parts = new Set([...Object.keys(a.parts), ...Object.keys(b.parts)]);
  if ([...parts].some((part) => a.parts[part] !== b.parts[part])) return false;
  return CODEBOOK_V1.slots.every(({ slot }) => sameAccessory(a.accessories?.[slot], b.accessories?.[slot]));
}

/**
 * The link a friend opens. Inside the desk it is the desk's own launch link,
 * so the visitor lands in the desk with the studio open; on the app's own page
 * it is that page with the outfit in its query.
 */
export function outfitLink(
  code: string,
  place: { readonly origin: string; readonly pathname: string; readonly inDesk: boolean },
): string {
  const query = `${OUTFIT_PARAM}=${code}`;
  return place.inDesk ? `${place.origin}/?launch=cmf-studio&${query}` : `${place.origin}${place.pathname}?${query}`;
}

/** The outfit code in a query string, or "" when there is none. */
export function outfitFromSearch(search: string): string {
  return new URLSearchParams(search).get(OUTFIT_PARAM) ?? "";
}

/** How long Share waits for the share service before keeping the long link. */
export const SHORT_LINK_TIMEOUT_MS = 3000;
/** The desk's share service (Pages Functions; functions/api/cmf/share.js). */
export const SHARE_SERVICE_PATH = "/api/cmf/share";

/**
 * Asks the desk's share service for a short link to this outfit, handing it
 * the card as the link's preview image. Answers "" when there is no service
 * (the app's own page, a desk on the Node server, offline), when it is slow
 * or when it refuses: the caller keeps the long link, which needs nothing.
 */
export async function shortOutfitLink(
  origin: string,
  code: string,
  language: string,
  card: Blob | null,
  style = "",
  timeoutMs = SHORT_LINK_TIMEOUT_MS,
): Promise<string> {
  try {
    const query = new URLSearchParams({ [OUTFIT_PARAM]: code, lang: language, ...(style ? { style } : {}) });
    const response = await fetch(`${origin}${SHARE_SERVICE_PATH}?${query}`, {
      method: "POST",
      headers: { "Content-Type": card ? "image/png" : "application/octet-stream" },
      body: card ?? new Uint8Array(),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return "";
    const answer = (await response.json()) as { url?: unknown };
    const url = typeof answer.url === "string" ? answer.url : "";
    // Only a link back to this origin: never hand the visitor somewhere the answer chose.
    return url.startsWith(`${origin}/s/`) ? url : "";
  } catch {
    return "";
  }
}
