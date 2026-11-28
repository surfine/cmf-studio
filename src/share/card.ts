// "My outfit" card: the studio's own stills as Store-style product imagery on
// white, inside a light System 6 document window. Drawn on a 2D canvas at
// share time; nothing is uploaded anywhere.

import type { CardText } from "./text.ts";

export type { CardText };

/** Portrait 4:5, the shape chat apps and photo feeds show largest on a phone. */
export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1350;

export interface CardInput {
  /** The main still (the back, where the outfit reads) and an optional second (the front). */
  readonly hero: CanvasImageSource;
  readonly second?: CanvasImageSource;
  readonly text: CardText;
  /** The kit's interface font (Chicago on the Classic appearances), for the title bar. */
  readonly chromeFont: string;
}

const INK = "#000000";
const PAPER = "#ffffff";
const GREY = "#6e6e73";
const DESK = "#eeeeee";
const SANS = '-apple-system, "SF Pro Display", "Helvetica Neue", "PingFang TC", "PingFang SC", Arial, sans-serif';

/** The opaque box of a still: stills are drawn on a clear background. */
export function contentBox(source: HTMLCanvasElement | OffscreenCanvas): {
  x: number;
  y: number;
  w: number;
  h: number;
} {
  const context = source.getContext("2d") as CanvasRenderingContext2D | null;
  const { width, height } = source;
  if (!context) return { x: 0, y: 0, w: width, h: height };
  const { data } = context.getImageData(0, 0, width, height);
  let left = width;
  let right = -1;
  let top = height;
  let bottom = -1;
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const at = (y * width + x) * 4;
      // Clear (the studio's stills) or near-white (the Duo scene's own backdrop) is background.
      const white = (data[at] ?? 0) > 244 && (data[at + 1] ?? 0) > 244 && (data[at + 2] ?? 0) > 244;
      if ((data[at + 3] ?? 0) > 8 && !white) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  }
  if (right < 0) return { x: 0, y: 0, w: width, h: height };
  return { x: left, y: top, w: right - left + 2, h: bottom - top + 2 };
}

const sizeOf = (source: CanvasImageSource): { w: number; h: number } => {
  const s = source as { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number };
  return { w: s.naturalWidth || s.width || 1, h: s.naturalHeight || s.height || 1 };
};

/** A still as a canvas cropped to the device, so the card can lay it out by its real size. */
export async function croppedStill(still: string | ImageBitmap): Promise<HTMLCanvasElement> {
  let image: CanvasImageSource = still as ImageBitmap;
  if (typeof still === "string") {
    const element = new Image();
    element.src = still;
    await element.decode();
    image = element;
  }
  const { w, h } = sizeOf(image);
  const full = document.createElement("canvas");
  full.width = w;
  full.height = h;
  full.getContext("2d")?.drawImage(image, 0, 0);
  const box = contentBox(full);
  const out = document.createElement("canvas");
  out.width = Math.max(1, box.w);
  out.height = Math.max(1, box.h);
  out.getContext("2d")?.drawImage(full, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
  return out;
}

/** Wraps text to a width; Chinese wraps between any two characters, other text between words. */
function lines(context: CanvasRenderingContext2D, text: string, width: number): string[] {
  const units = /[　-鿿]/.test(text) ? [...text] : text.split(/(\s+)/);
  const out: string[] = [];
  let line = "";
  for (const unit of units) {
    const next = line + unit;
    if (line && context.measureText(next).width > width) {
      out.push(line.trimEnd());
      line = unit.trimStart();
    } else line = next;
  }
  if (line.trim()) out.push(line.trimEnd());
  return out;
}

/** Draws the card. Layout numbers are in card pixels (1080 wide). */
export function drawCard(canvas: HTMLCanvasElement, input: CardInput): void {
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no 2D canvas");
  const { text } = input;

  // The desk behind the window, then the window: a one-pixel frame and the
  // System 6 drop shadow, drawn at 2x like the rest of the card.
  context.fillStyle = DESK;
  context.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  const win = { x: 48, y: 48, w: CARD_WIDTH - 104, h: CARD_HEIGHT - 104 };
  context.fillStyle = INK;
  context.fillRect(win.x + 4, win.y + 4, win.w, win.h);
  context.fillStyle = PAPER;
  context.fillRect(win.x, win.y, win.w, win.h);
  context.strokeStyle = INK;
  context.lineWidth = 2;
  context.strokeRect(win.x + 1, win.y + 1, win.w - 2, win.h - 2);

  // Title bar: six pinstripes either side of the title, a close box at the left.
  const bar = { x: win.x, y: win.y, w: win.w, h: 44 };
  for (let i = 0; i < 6; i += 1) {
    context.fillStyle = INK;
    context.fillRect(bar.x + 4, bar.y + 8 + i * 5, bar.w - 8, 2);
  }
  context.fillStyle = PAPER;
  context.fillRect(bar.x + 18, bar.y + 8, 32, 28);
  context.fillStyle = INK;
  context.fillRect(bar.x + 22, bar.y + 10, 24, 24);
  context.fillStyle = PAPER;
  context.fillRect(bar.x + 24, bar.y + 12, 20, 20);
  context.font = `28px ${input.chromeFont}`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  const titleWidth = context.measureText(text.title).width + 28;
  context.fillStyle = PAPER;
  context.fillRect(bar.x + bar.w / 2 - titleWidth / 2, bar.y + 4, titleWidth, bar.h - 8);
  context.fillStyle = INK;
  context.fillText(text.title, bar.x + bar.w / 2, bar.y + bar.h / 2 + 1);
  context.fillRect(bar.x, bar.y + bar.h, bar.w, 2);

  // Product imagery on white: the back large, the front tucked behind it to
  // the right, both standing on the same baseline as on a Store page.
  const stage = { x: win.x + 40, y: bar.y + bar.h + 48, w: win.w - 80, h: 760 };
  const hero = sizeOf(input.hero);
  const second = input.second ? sizeOf(input.second) : null;
  const heroScale = Math.min((stage.w * (second ? 0.62 : 0.9)) / hero.w, stage.h / hero.h);
  const heroW = hero.w * heroScale;
  const heroH = hero.h * heroScale;
  const baseline = stage.y + stage.h;
  if (input.second && second) {
    const scale = Math.min((stage.w * 0.5) / second.w, (stage.h * 0.94) / second.h);
    const w = second.w * scale;
    const h = second.h * scale;
    context.drawImage(input.second, stage.x + stage.w - w, baseline - h, w, h);
    context.drawImage(input.hero, stage.x + stage.w * 0.04, baseline - heroH, heroW, heroH);
  } else {
    context.drawImage(input.hero, stage.x + (stage.w - heroW) / 2, baseline - heroH, heroW, heroH);
  }

  // Names, in the Store's register: product, colour, then what it wears.
  const left = win.x + 56;
  const width = win.w - 112;
  let y = baseline + 64;
  context.textAlign = "left";
  context.textBaseline = "alphabetic";
  context.fillStyle = INK;
  context.font = `600 54px ${SANS}`;
  for (const line of lines(context, text.product, width)) {
    context.fillText(line, left, y);
    y += 62;
  }
  context.font = `400 32px ${SANS}`;
  context.fillStyle = GREY;
  for (const line of lines(context, text.finish, width)) {
    context.fillText(line, left, y);
    y += 42;
  }
  y += 10;
  context.fillStyle = INK;
  context.font = `400 30px ${SANS}`;
  for (const accessory of text.accessories) {
    for (const line of lines(context, accessory, width)) {
      if (y > win.y + win.h - 90) break;
      context.fillText(line, left, y);
      y += 40;
    }
  }

  // Foot: a dotted rule and where it was made.
  const foot = win.y + win.h - 56;
  context.fillStyle = INK;
  for (let x = left; x < left + width; x += 6) context.fillRect(x, foot - 26, 2, 2);
  context.font = `22px ${input.chromeFont}`;
  context.fillText(text.footer, left, foot + 2);
}

export function cardBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("the card could not be drawn"))), "image/png"),
  );
}
