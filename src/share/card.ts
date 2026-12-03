// "My outfit" card: the studio's own stills as Store-style product imagery on
// white, inside a document window of whichever of the desk's twelve
// appearances the sharer picks (appearances.ts holds each one's real values). Drawn on a 2D canvas at
// share time; nothing is uploaded anywhere.

import {
  CARD_LOOKS,
  type CardAppearanceId,
  type CardArt,
  type CardLook,
  DEFAULT_CARD_APPEARANCE,
  type DeskLayer,
  type Stop,
} from "./appearances.ts";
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
  /** Which of the desk's twelve appearances the card wears; System 6 when absent. */
  readonly appearance?: CardAppearanceId;
  /** The desk's art for that appearance (loadCardArt); drawn shapes stand in for what is missing. */
  readonly art?: CardArt;
}

const PAPER = "#ffffff";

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

type Box = { x: number; y: number; w: number; h: number };

/** CSS pixels to card pixels: the card is drawn at 2x. */
const PX = 2;

function roundRect(context: CanvasRenderingContext2D, box: Box, radius: readonly [number, number]): void {
  const [top, bottom] = radius;
  context.beginPath();
  if (top || bottom) context.roundRect(box.x, box.y, box.w, box.h, [top, top, bottom, bottom]);
  else context.rect(box.x, box.y, box.w, box.h);
}

/** A vertical gradient (or flat fill) from colour stops over a span. */
function vertical(
  context: CanvasRenderingContext2D,
  stops: readonly Stop[],
  y0: number,
  y1: number,
): string | CanvasGradient {
  if (stops.length < 2) return stops[0]?.[0] ?? PAPER;
  const gradient = context.createLinearGradient(0, y0, 0, y1);
  for (const [color, at] of stops) gradient.addColorStop(Math.min(1, Math.max(0, at)), color);
  return gradient;
}

/** Paints the desk's layers over the whole card, as the desk's CSS paints its background. */
function paintDesk(context: CanvasRenderingContext2D, layers: readonly DeskLayer[], art: CardArt): void {
  const W = CARD_WIDTH;
  const H = CARD_HEIGHT;
  for (const layer of layers) {
    context.save();
    switch (layer.kind) {
      case "linear": {
        // CSS angles point the gradient line from 12 o'clock clockwise, through the box's centre.
        const a = (layer.angle * Math.PI) / 180;
        const half = (Math.abs(W * Math.sin(a)) + Math.abs(H * Math.cos(a))) / 2;
        const dx = Math.sin(a) * half;
        const dy = -Math.cos(a) * half;
        const gradient = context.createLinearGradient(W / 2 - dx, H / 2 - dy, W / 2 + dx, H / 2 + dy);
        for (const [color, at] of layer.stops) gradient.addColorStop(at, color);
        context.fillStyle = gradient;
        context.fillRect(0, 0, W, H);
        break;
      }
      case "radial": {
        // An ellipse with radii as fractions of the box: a unit circle, scaled.
        context.translate(layer.cx * W, layer.cy * H);
        context.scale(layer.rx * W, layer.ry * H);
        const gradient = context.createRadialGradient(0, 0, 0, 0, 0, 1);
        for (const [color, at] of layer.stops) gradient.addColorStop(at, color);
        context.fillStyle = gradient;
        context.fillRect(-4, -4, 8, 8);
        break;
      }
      case "checker": {
        const cell = layer.cell * PX;
        context.fillStyle = layer.b;
        context.fillRect(0, 0, W, H);
        context.fillStyle = layer.a;
        for (let y = 0; y < H; y += cell)
          for (let x = (y / cell) % 2 ? 0 : cell; x < W; x += cell * 2) context.fillRect(x, y, cell, cell);
        break;
      }
      case "hatch": {
        const every = layer.every * PX;
        context.strokeStyle = layer.color;
        context.lineWidth = PX * Math.SQRT1_2;
        context.beginPath();
        for (let c = -H; c < W + H; c += every * Math.SQRT2) {
          context.moveTo(c, 0);
          context.lineTo(c + H, H);
        }
        context.stroke();
        break;
      }
      case "grid": {
        const every = layer.every * PX;
        context.fillStyle = layer.color;
        for (let y = 0; y < H; y += every) context.fillRect(0, y, W, PX);
        for (let x = 0; x < W; x += every) context.fillRect(x, 0, PX, H);
        break;
      }
      case "tile": {
        const image = art.get(layer.src);
        if (!image) break;
        const pattern = context.createPattern(image, "repeat");
        if (!pattern) break;
        pattern.setTransform(new DOMMatrix().scale((layer.w * PX) / image.width, (layer.h * PX) / image.height));
        context.fillStyle = pattern;
        context.fillRect(0, 0, W, H);
        break;
      }
    }
    context.restore();
  }
}

/** A gel (Aqua to Lion) or flat (Yosemite on) traffic light, drawn where the desk's own PNG is absent. */
function drawnLight(
  context: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  index: number,
  gel: boolean,
): void {
  const [color, rim] = (gel ? LIGHTS.gel : LIGHTS.flat)[index] ?? LIGHTS.flat[0];
  context.beginPath();
  context.arc(cx, cy, r, 0, Math.PI * 2);
  context.fillStyle = color;
  context.fill();
  context.lineWidth = 1;
  context.strokeStyle = rim;
  context.stroke();
  if (!gel) return;
  const shine = context.createLinearGradient(0, cy - r, 0, cy);
  shine.addColorStop(0, "rgba(255,255,255,.85)");
  shine.addColorStop(1, "rgba(255,255,255,0)");
  context.beginPath();
  context.ellipse(cx, cy - r * 0.45, r * 0.62, r * 0.42, 0, 0, Math.PI * 2);
  context.fillStyle = shine;
  context.fill();
}

const LIGHTS = {
  gel: [
    ["#e0443e", "#a3201b"],
    ["#e9a92c", "#a06a10"],
    ["#5fb43a", "#2f7a1c"],
  ],
  flat: [
    ["#ff5f57", "#e0443e"],
    ["#febc2e", "#dea123"],
    ["#28c840", "#1aab29"],
  ],
} as const;

/** A square box with a one-pixel outline on a plate of the bar's colour: System 6 and 7's close and zoom boxes. */
function classicBox(
  context: CanvasRenderingContext2D,
  x: number,
  mid: number,
  plate: string,
  face: string,
  outline: string,
): void {
  const s = 11 * PX;
  context.fillStyle = plate;
  context.fillRect(x - PX * 2, mid - s / 2 - PX, s + PX * 4, s + PX * 2);
  context.fillStyle = outline;
  context.fillRect(x, mid - s / 2, s, s);
  context.fillStyle = face;
  context.fillRect(x + PX, mid - s / 2 + PX, s - PX * 2, s - PX * 2);
}

/** Platinum's and NeXTSTEP's bevelled box: dark outline, light top-left, shade bottom-right. */
function bevelBox(context: CanvasRenderingContext2D, x: number, y: number, size: number, face: string): void {
  context.fillStyle = "#222222";
  context.fillRect(x, y, size, size);
  context.fillStyle = "#ffffff";
  context.fillRect(x + PX, y + PX, size - PX * 2, size - PX * 2);
  context.fillStyle = "#777777";
  context.fillRect(x + PX * 2, y + PX * 2, size - PX * 3, size - PX * 3);
  context.fillStyle = face;
  context.fillRect(x + PX * 2, y + PX * 2, size - PX * 4, size - PX * 4);
}

/** The title bar: fill, pattern, controls, title. */
function drawTitleBar(context: CanvasRenderingContext2D, look: CardLook, bar: Box, title: string, art: CardArt): void {
  const spec = look.bar;
  const mid = bar.y + bar.h / 2;
  context.save();
  roundRect(context, { ...bar, h: bar.h + look.window.radius[0] * PX }, [look.window.radius[0] * PX, 0]);
  context.clip();
  context.fillStyle = vertical(context, spec.fill, bar.y, bar.y + bar.h);
  context.fillRect(bar.x, bar.y, bar.w, bar.h);
  context.restore();

  const { title: type } = spec;
  context.font = `${type.weight} ${type.size * PX}px ${type.font}`;
  context.textBaseline = "middle";
  context.textAlign = "center";
  const titleWidth = context.measureText(title).width;
  const plate = spec.fill[0]?.[0] ?? PAPER;
  const plateTitle = () => {
    context.fillStyle = plate;
    context.fillRect(bar.x + bar.w / 2 - titleWidth / 2 - 8 * PX, bar.y + PX, titleWidth + 16 * PX, bar.h - PX * 2);
  };

  switch (spec.kind) {
    case "pinstripe":
    case "system7": {
      // Six stripes, a CSS pixel on and one off, broken by the title and the boxes.
      const stripes = spec.stripes;
      if (stripes) {
        context.fillStyle = stripes.color;
        for (let i = 0; i < 6; i += 1)
          context.fillRect(bar.x + PX, mid - 5.5 * PX + i * stripes.period * PX, bar.w - PX * 2, PX);
      }
      plateTitle();
      const face = spec.kind === "system7" ? "rgb(204,204,255)" : "#ffffff";
      const outline = spec.kind === "system7" ? "rgb(51,51,102)" : "#000000";
      classicBox(context, bar.x + 8 * PX, mid, plate, face, outline);
      const zoom = bar.x + bar.w - 19 * PX;
      classicBox(context, zoom, mid, plate, face, outline);
      context.fillStyle = outline;
      context.fillRect(zoom, mid - 5.5 * PX, 6 * PX, PX);
      context.fillRect(zoom + 5 * PX, mid - 5.5 * PX, PX, 6 * PX);
      break;
    }
    case "platinum": {
      // Mac OS 8's ridges: a light and a dark line, a CSS pixel each, between bevels.
      for (let y = mid - 6 * PX; y < mid + 6 * PX; y += 2 * PX) {
        context.fillStyle = spec.stripes?.light ?? "#ffffff";
        context.fillRect(bar.x + 6 * PX, y, bar.w - 12 * PX, PX);
        context.fillStyle = spec.stripes?.color ?? "#777777";
        context.fillRect(bar.x + 6 * PX, y + PX, bar.w - 12 * PX, PX);
      }
      plateTitle();
      const size = 13 * PX;
      for (const x of [bar.x + 6 * PX, bar.x + bar.w - 6 * PX - size, bar.x + bar.w - 6 * PX - size * 2 - 3 * PX]) {
        context.fillStyle = plate;
        context.fillRect(x - 2 * PX, bar.y + PX, size + 4 * PX, bar.h - PX * 2);
        bevelBox(context, x, mid - size / 2, size, "#cccccc");
      }
      break;
    }
    case "drawing": {
      // The drawing board's boxes are its own frame art; drawn as outlines without it.
      const size = 11 * PX;
      const boxes: [string, number][] = [
        ["close", bar.x + 7 * PX],
        ["collapse", bar.x + bar.w - 7 * PX - size],
        ["zoom", bar.x + bar.w - 7 * PX - size * 2 - 5 * PX],
      ];
      for (const [name, x] of boxes) {
        const image = art.get(`drawing-board/frame-box-${name}.png`);
        if (image) {
          context.imageSmoothingEnabled = false;
          context.drawImage(image, x, mid - size / 2, size, size);
          context.imageSmoothingEnabled = true;
        } else {
          context.strokeStyle = look.ink;
          context.lineWidth = PX;
          context.strokeRect(x + PX / 2, mid - size / 2 + PX / 2, size - PX, size - PX);
        }
      }
      break;
    }
    case "lamps": {
      const stripes = spec.stripes;
      if (stripes) {
        context.fillStyle = stripes.color;
        for (let y = bar.y; y < bar.y + bar.h; y += stripes.period) context.fillRect(bar.x, y, bar.w, PX);
      }
      const lamps = spec.lamps;
      if (lamps) {
        ["close", "minimize", "zoom"].forEach((name, index) => {
          const cx = bar.x + (lamps.x + index * lamps.step) * PX;
          const image = art.get(`${lamps.dir}/lamp-${name}.png`);
          const size = lamps.size * PX;
          if (image) context.drawImage(image, cx - size / 2, mid - size / 2, size, size);
          else drawnLight(context, cx, mid, size * 0.36, index, lamps.gel);
        });
      }
      break;
    }
    case "nextstep": {
      // Miniaturize at the left, close at the right, each a bevelled grey button.
      const size = 15 * PX;
      const left = bar.x + 4 * PX;
      bevelBox(context, left, mid - size / 2, size, "rgb(170,170,170)");
      context.strokeStyle = "#000000";
      context.lineWidth = PX;
      context.strokeRect(left + 4.5 * PX, mid - 3.5 * PX, 6 * PX, 6 * PX);
      const right = bar.x + bar.w - 4 * PX - size;
      bevelBox(context, right, mid - size / 2, size, "rgb(170,170,170)");
      context.lineWidth = PX * 1.5;
      context.beginPath();
      context.moveTo(right + 4 * PX, mid - 4 * PX);
      context.lineTo(right + 11 * PX, mid + 3 * PX);
      context.moveTo(right + 11 * PX, mid - 4 * PX);
      context.lineTo(right + 4 * PX, mid + 3 * PX);
      context.stroke();
      break;
    }
  }

  if (type.shadow) {
    context.fillStyle = type.shadow;
    context.fillText(title, bar.x + bar.w / 2, mid + PX * 1.5);
  }
  context.fillStyle = type.color;
  context.fillText(title, bar.x + bar.w / 2, mid + PX / 2);
  if (spec.line) {
    context.fillStyle = spec.line;
    context.fillRect(bar.x, bar.y + bar.h - PX, bar.w, PX);
  }
}

/** Draws the card. Layout numbers are in card pixels (1080 wide). */
export function drawCard(canvas: HTMLCanvasElement, input: CardInput): void {
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no 2D canvas");
  context.imageSmoothingQuality = "high";
  const { text } = input;
  const art: CardArt = input.art ?? new Map();
  const look = CARD_LOOKS[input.appearance ?? DEFAULT_CARD_APPEARANCE];
  const spec = look.window;
  const radius: [number, number] = [spec.radius[0] * PX, spec.radius[1] * PX];

  paintDesk(context, look.desk, art);

  // The window: its shadows, its body, its frame.
  const inset = 48;
  const win = { x: inset, y: inset, w: CARD_WIDTH - inset * 2 - PX, h: CARD_HEIGHT - inset * 2 - PX };
  for (const shadow of spec.shadows) {
    context.save();
    if (shadow.blur > 0) {
      context.shadowColor = shadow.color;
      context.shadowBlur = shadow.blur * PX;
      context.shadowOffsetX = shadow.x * PX;
      context.shadowOffsetY = shadow.y * PX;
      roundRect(context, win, radius);
      context.fillStyle = "#000000";
      context.fill();
    } else {
      context.fillStyle = shadow.color;
      roundRect(context, { ...win, x: win.x + shadow.x * PX, y: win.y + shadow.y * PX }, radius);
      context.fill();
    }
    context.restore();
  }
  context.save();
  roundRect(context, win, radius);
  context.clip();
  context.clearRect(win.x, win.y, win.w, win.h);
  paintDesk(context, look.desk, art);
  context.fillStyle = spec.body;
  context.fillRect(win.x, win.y, win.w, win.h);
  if (spec.bodyStripes) {
    context.fillStyle = spec.bodyStripes[1];
    for (let y = win.y + PX; y < win.y + win.h; y += PX * 2) context.fillRect(win.x, y, win.w, PX);
  }
  const bar = { x: win.x, y: win.y, w: win.w, h: look.bar.height * PX };
  drawTitleBar(context, look, bar, text.title, art);

  // The content well the product stands in.
  const pad = spec.well === "none" ? 0 : 8 * PX;
  const well = { x: win.x + pad, y: bar.y + bar.h + pad, w: win.w - pad * 2, h: win.h - bar.h - pad * 2 };
  context.fillStyle = spec.paper;
  context.fillRect(well.x, well.y, well.w, well.h);
  const paperTile = spec.paperTile && art.get(spec.paperTile.src);
  if (spec.paperTile && paperTile) {
    const pattern = context.createPattern(paperTile, "repeat");
    if (pattern) {
      pattern.setTransform(
        new DOMMatrix().scale((spec.paperTile.w * PX) / paperTile.width, (spec.paperTile.h * PX) / paperTile.height),
      );
      context.fillStyle = pattern;
      context.fillRect(well.x, well.y, well.w, well.h);
    }
  }
  if (spec.well === "line") {
    context.fillStyle = spec.wellLine ?? look.ink;
    context.fillRect(well.x - PX, well.y - PX, well.w + PX * 2, PX);
    context.fillRect(well.x - PX, well.y + well.h, well.w + PX * 2, PX);
    context.fillRect(well.x - PX, well.y, PX, well.h);
    context.fillRect(well.x + well.w, well.y, PX, well.h);
  } else if (spec.well === "bevel") {
    // Sunk into the window: shade above and left, light below and right.
    context.fillStyle = "rgb(85,85,85)";
    context.fillRect(well.x - PX, well.y - PX, well.w + PX, PX);
    context.fillRect(well.x - PX, well.y - PX, PX, well.h + PX);
    context.fillStyle = "#ffffff";
    context.fillRect(well.x, well.y + well.h, well.w + PX, PX);
    context.fillRect(well.x + well.w, well.y, PX, well.h + PX);
  }
  context.restore();
  if (spec.border) {
    context.save();
    roundRect(context, { x: win.x + PX / 2, y: win.y + PX / 2, w: win.w - PX, h: win.h - PX }, [
      Math.max(0, radius[0] - PX / 2),
      Math.max(0, radius[1] - PX / 2),
    ]);
    context.lineWidth = PX;
    context.strokeStyle = spec.border;
    context.stroke();
    context.restore();
  }

  // Product imagery on the well: the back large, the front tucked behind it to
  // the right, both standing on the same baseline as on a Store page.
  const stage = { x: well.x + 40, y: well.y + 44, w: well.w - 80, h: 740 - (bar.h - 38) - pad };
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

  // Names, in the appearance's own type: product, colour, then what it wears.
  const left = well.x + 52;
  const width = well.w - 104;
  let y = baseline + 66;
  context.textAlign = "left";
  context.textBaseline = "alphabetic";
  context.fillStyle = look.ink;
  context.font = `${look.heading.weight} 48px ${look.heading.font}`;
  for (const line of lines(context, text.product, width)) {
    context.fillText(line, left, y);
    y += 58;
  }
  context.font = `400 28px ${look.body}`;
  context.fillStyle = look.muted;
  for (const line of lines(context, text.finish, width)) {
    context.fillText(line, left, y);
    y += 38;
  }
  y += 14;
  context.fillStyle = look.ink;
  context.font = `400 27px ${look.body}`;
  const foot = well.y + well.h - 44;
  for (const accessory of text.accessories) {
    for (const line of lines(context, accessory, width)) {
      if (y > foot - 52) break;
      context.fillText(line, left, y);
      y += 38;
    }
  }

  // Foot: a rule in the appearance's manner and where it was made.
  context.fillStyle = look.ruleColor;
  if (look.rule === "dotted") for (let x = left; x < left + width; x += 3 * PX) context.fillRect(x, foot - 28, PX, PX);
  else if (look.rule === "groove") {
    context.fillRect(left, foot - 29, width, PX);
    context.fillStyle = "#ffffff";
    context.fillRect(left, foot - 27, width, PX);
  } else context.fillRect(left, foot - 28, width, PX / 2 + 0.5);
  context.fillStyle = look.muted;
  const footType = look.bar.title;
  context.font = `${footType.font.startsWith("Chicago") ? 600 : 400} ${11 * PX}px ${footType.font}`;
  context.fillText(text.footer, left, foot + 4);
}

export function cardBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("the card could not be drawn"))), "image/png"),
  );
}
