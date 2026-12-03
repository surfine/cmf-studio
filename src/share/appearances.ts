// How an outfit card dresses in each of the desk's twelve appearances. The
// values are the desk's own, as its stylesheets compute them on a TeachText
// window (apps/desktop/styles/, measured 2026-12-04): desk background, window
// frame and shadow, title bar, title type, the content well, and the window
// controls. Lengths are CSS pixels; the card draws them at 2x. The art (the
// era's traffic lights, wallpaper tiles, frame boxes) is the desk's own PNGs,
// fetched from the desk this app runs in; standalone, where they are absent,
// the card draws the same shapes in the same colours instead. The fonts are
// the desk's own faces, which the bridge declares in this document.
// The product imagery never changes: only what is around it.

import type { StringKey } from "../strings/index.ts";
import { CARD_APPEARANCE_IDS, type CardAppearanceId } from "./appearance-ids.ts";

export { cardAppearanceId, DEFAULT_CARD_APPEARANCE } from "./appearance-ids.ts";
export type { CardAppearanceId };

/** A colour stop: colour, then position 0–1. */
export type Stop = readonly [string, number];

/** One layer of the desk, bottom first. Positions and radii are fractions of the card. */
export type DeskLayer =
  | { readonly kind: "linear"; readonly angle: number; readonly stops: readonly Stop[] }
  | {
      readonly kind: "radial";
      readonly rx: number;
      readonly ry: number;
      readonly cx: number;
      readonly cy: number;
      readonly stops: readonly Stop[];
    }
  /** A one-pixel checkerboard (System 6/7, NeXTSTEP), `a` on the top-right and bottom-left cells. */
  | { readonly kind: "checker"; readonly a: string; readonly b: string; readonly cell: number }
  /** NeXTSTEP's 135° hatching. */
  | { readonly kind: "hatch"; readonly color: string; readonly every: number }
  /** Dewfall's hairline grid. */
  | { readonly kind: "grid"; readonly color: string; readonly every: number }
  /** A wallpaper tile from the desk; skipped when it cannot be fetched. */
  | { readonly kind: "tile"; readonly src: string; readonly w: number; readonly h: number };

/** The kind of title bar, which decides how its pattern and controls are drawn. */
export type BarKind = "pinstripe" | "system7" | "platinum" | "drawing" | "lamps" | "nextstep";

export interface CardLook {
  readonly id: CardAppearanceId;
  readonly labelKey: StringKey;
  readonly desk: readonly DeskLayer[];
  readonly window: {
    /** Corner radii, CSS px: top, then bottom. */
    readonly radius: readonly [number, number];
    readonly border: string | null;
    /** Hard shadows have no blur (the Classic 1px drop shadow). */
    readonly shadows: readonly {
      readonly x: number;
      readonly y: number;
      readonly blur: number;
      readonly color: string;
    }[];
    /** The window's own body, around the content well. */
    readonly body: string;
    /** Aqua's body pinstripes: two colours a CSS pixel each. */
    readonly bodyStripes?: readonly [string, string];
    /** The content well the product stands in, and how its edge is drawn. */
    readonly paper: string;
    readonly paperTile?: { readonly src: string; readonly w: number; readonly h: number };
    readonly well: "none" | "line" | "bevel";
    readonly wellLine?: string;
  };
  readonly bar: {
    readonly kind: BarKind;
    readonly height: number;
    readonly fill: readonly Stop[];
    readonly line: string | null;
    /** Stripes across the bar: colour, then the period and the line in CSS px. */
    readonly stripes?: { readonly color: string; readonly light?: string; readonly period: number };
    readonly title: {
      readonly font: string;
      readonly size: number;
      readonly weight: number;
      readonly color: string;
      readonly shadow?: string;
    };
    /** The era's traffic lights: the desk's PNG per light, its drawn size, first centre and step (CSS px). */
    readonly lamps?: {
      readonly dir: string;
      readonly size: number;
      readonly x: number;
      readonly step: number;
      readonly gel: boolean;
    };
  };
  /** Names on the card: the product in `heading`, the rest in `body`; the foot in the bar's title font. */
  readonly heading: { readonly font: string; readonly weight: number };
  readonly body: string;
  readonly ink: string;
  readonly muted: string;
  readonly rule: "dotted" | "hairline" | "groove";
  readonly ruleColor: string;
  /** Faces to wait for before drawing, as CSS font shorthands the desk declares. */
  readonly faces: readonly string[];
}

const CHICAGO = 'Chicago_12, Chicago, Charcoal, "Songti SC", "SimSun", "STSong", serif';
const CHICAGO_HEADING = 'Chicago, Chicago_12, Charcoal, "Songti SC", "SimSun", "STSong", serif';
const GENEVA = 'Geneva, Verdana, "Songti SC", "SimSun", "STSong", sans-serif';
const CHARCOAL =
  'Charcoal, "Charcoal CY", "Platinum Asap", Geneva, "ChicagoFLF", Chicago, "STSong", "Songti SC", "SimSun", serif';
const LUCIDA = '"Lucida Grande", "Lucida Sans Unicode", "Hiragino Sans GB", "STHeiti", "Microsoft YaHei", sans-serif';
const HELVETICA_NEUE = '"Helvetica Neue", Helvetica, "Heiti SC", "STHeiti", "Microsoft YaHei", sans-serif';
const SF = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Segoe UI", sans-serif';
const HELVETICA = 'Helvetica, Arial, "PingFang SC", "Microsoft YaHei", sans-serif';

const CLASSIC_FACES = ["600 24px Chicago_12", "48px Chicago"];
const PLATINUM_FACES = ['700 24px "Platinum Asap"', '400 24px "Platinum Asap"'];

const flat = (color: string): readonly Stop[] => [[color, 0]];
const rgba = (r: number, g: number, b: number, a = 1): string => `rgba(${r},${g},${b},${a})`;
const clear = "rgba(0,0,0,0)";

export const CARD_LOOKS: Readonly<Record<CardAppearanceId, CardLook>> = {
  classic: {
    id: "classic",
    labelKey: "cmf_appearance_classic",
    desk: [{ kind: "checker", a: "#000000", b: "#ffffff", cell: 1 }],
    window: {
      radius: [0, 0],
      border: "#000000",
      shadows: [{ x: 1, y: 1, blur: 0, color: "#000000" }],
      body: "#ffffff",
      paper: "#ffffff",
      well: "none",
    },
    bar: {
      kind: "pinstripe",
      height: 19,
      fill: flat("#ffffff"),
      line: "#000000",
      stripes: { color: "#000000", period: 2 },
      title: { font: CHICAGO, size: 12, weight: 600, color: "#000000" },
    },
    heading: { font: CHICAGO_HEADING, weight: 400 },
    body: GENEVA,
    ink: "#000000",
    muted: "#000000",
    rule: "dotted",
    ruleColor: "#000000",
    faces: CLASSIC_FACES,
  },
  "system-7": {
    id: "system-7",
    labelKey: "cmf_appearance_system_7",
    desk: [{ kind: "checker", a: "#666666", b: "#aaaaaa", cell: 1 }],
    window: {
      radius: [0, 0],
      border: "#000000",
      shadows: [{ x: 1, y: 1, blur: 0, color: "#000000" }],
      body: "#ffffff",
      paper: "#ffffff",
      well: "none",
    },
    bar: {
      kind: "system7",
      height: 20,
      fill: flat("#eeeeee"),
      line: "#000000",
      stripes: { color: "#777777", period: 2 },
      title: { font: CHICAGO, size: 12, weight: 600, color: "#000000" },
    },
    heading: { font: CHICAGO_HEADING, weight: 400 },
    body: GENEVA,
    ink: "#000000",
    muted: "#444444",
    rule: "hairline",
    ruleColor: "#777777",
    faces: CLASSIC_FACES,
  },
  platinum: {
    id: "platinum",
    labelKey: "cmf_appearance_platinum",
    desk: [
      { kind: "linear", angle: 180, stops: flat("rgb(74,113,171)") },
      { kind: "tile", src: "platinum/azul-tile.png", w: 96, h: 96 },
    ],
    window: {
      radius: [0, 0],
      border: "#000000",
      shadows: [{ x: 1, y: 1, blur: 0, color: "#000000" }],
      body: "#cccccc",
      paper: "#dddddd",
      well: "bevel",
    },
    bar: {
      kind: "platinum",
      height: 21,
      fill: flat("#cccccc"),
      line: "#000000",
      stripes: { color: "#777777", light: "#ffffff", period: 2 },
      title: { font: CHARCOAL, size: 12, weight: 700, color: "#000000" },
    },
    heading: { font: CHARCOAL, weight: 700 },
    body: CHARCOAL,
    ink: "#000000",
    muted: "#444444",
    rule: "groove",
    ruleColor: "#999999",
    faces: PLATINUM_FACES,
  },
  "drawing-board": {
    id: "drawing-board",
    labelKey: "cmf_appearance_drawing_board",
    desk: [
      { kind: "linear", angle: 180, stops: flat("rgb(226,219,209)") },
      { kind: "tile", src: "drawing-board/desktop-ppat-7115.png", w: 256, h: 128 },
    ],
    window: {
      radius: [0, 0],
      border: "#313131",
      shadows: [],
      body: "rgb(205,198,189)",
      paper: "rgb(245,238,227)",
      paperTile: { src: "drawing-board/paper-ppat-7120.png", w: 128, h: 128 },
      well: "line",
      wellLine: "#313131",
    },
    bar: {
      kind: "drawing",
      height: 21,
      fill: flat("rgb(205,198,189)"),
      line: "#313131",
      title: { font: CHARCOAL, size: 12, weight: 700, color: "rgb(49,49,49)" },
    },
    heading: { font: CHARCOAL, weight: 700 },
    body: CHARCOAL,
    ink: "rgb(49,49,49)",
    muted: "rgb(96,90,82)",
    rule: "hairline",
    ruleColor: "rgb(49,49,49)",
    faces: PLATINUM_FACES,
  },
  aqua: {
    id: "aqua",
    labelKey: "cmf_appearance_aqua",
    desk: [
      {
        kind: "linear",
        angle: 128,
        stops: [
          ["rgb(42,86,140)", 0],
          ["rgb(59,107,163)", 0.16],
          ["rgb(77,134,186)", 0.32],
          ["rgb(110,166,214)", 0.42],
          ["rgb(168,208,242)", 0.5],
          ["rgb(110,166,214)", 0.58],
          ["rgb(77,133,186)", 0.72],
          ["rgb(53,95,146)", 0.88],
          ["rgb(36,72,112)", 1],
        ],
      },
      {
        kind: "radial",
        rx: 0.7,
        ry: 0.4,
        cx: 0.72,
        cy: 0.78,
        stops: [
          [rgba(40, 90, 150, 0.42), 0],
          [clear, 0.55],
        ],
      },
      {
        kind: "radial",
        rx: 0.45,
        ry: 0.28,
        cx: 0.62,
        cy: 0.58,
        stops: [
          [rgba(120, 180, 230, 0.22), 0],
          [clear, 0.58],
        ],
      },
      {
        kind: "radial",
        rx: 0.55,
        ry: 0.32,
        cx: 0.48,
        cy: 0.42,
        stops: [
          [rgba(180, 220, 255, 0.32), 0],
          [clear, 0.6],
        ],
      },
      {
        kind: "radial",
        rx: 0.4,
        ry: 0.22,
        cx: 0.34,
        cy: 0.28,
        stops: [
          [rgba(220, 240, 255, 0.35), 0],
          [clear, 0.55],
        ],
      },
      {
        kind: "radial",
        rx: 0.9,
        ry: 0.55,
        cx: 0.18,
        cy: 0.06,
        stops: [
          [rgba(255, 255, 255, 0.52), 0],
          [clear, 0.42],
        ],
      },
    ],
    window: {
      radius: [8, 2],
      border: "rgb(139,139,139)",
      shadows: [
        { x: 0, y: 1, blur: 0, color: rgba(0, 0, 0, 0.35) },
        { x: 0, y: 2, blur: 3, color: rgba(0, 0, 0, 0.32) },
        { x: 0, y: 5, blur: 10, color: rgba(0, 0, 0, 0.22) },
      ],
      body: "rgb(241,241,241)",
      bodyStripes: ["rgb(241,241,241)", "#ffffff"],
      paper: "#ffffff",
      well: "line",
      wellLine: "rgb(139,139,139)",
    },
    bar: {
      kind: "lamps",
      height: 22,
      fill: [
        ["#ffffff", 0],
        ["rgb(240,240,240)", 0.25],
        ["rgb(232,232,232)", 0.7],
        ["rgb(222,222,222)", 1],
      ],
      line: "rgb(127,127,127)",
      stripes: { color: "rgba(255,255,255,.7)", period: 4 },
      title: { font: LUCIDA, size: 13, weight: 600, color: "rgb(25,25,25)" },
      lamps: { dir: "aqua", size: 17, x: 15.5, step: 22, gel: true },
    },
    heading: { font: LUCIDA, weight: 700 },
    body: LUCIDA,
    ink: "rgb(23,23,23)",
    muted: "#666666",
    rule: "hairline",
    ruleColor: "rgb(200,200,200)",
    faces: [],
  },
  tiger: {
    id: "tiger",
    labelKey: "cmf_appearance_tiger",
    desk: [
      {
        kind: "linear",
        angle: 128,
        stops: [
          ["rgb(50,99,154)", 0],
          ["rgb(61,112,168)", 0.18],
          ["rgb(82,137,190)", 0.34],
          ["rgb(115,170,216)", 0.44],
          ["rgb(164,204,234)", 0.5],
          ["rgb(115,170,216)", 0.56],
          ["rgb(79,134,188)", 0.7],
          ["rgb(58,104,152)", 0.88],
          ["rgb(45,85,132)", 1],
        ],
      },
      {
        kind: "radial",
        rx: 0.65,
        ry: 0.38,
        cx: 0.78,
        cy: 0.8,
        stops: [
          [rgba(50, 95, 148, 0.32), 0],
          [clear, 0.55],
        ],
      },
      {
        kind: "radial",
        rx: 0.9,
        ry: 0.55,
        cx: 0.2,
        cy: 0.08,
        stops: [
          [rgba(255, 255, 255, 0.36), 0],
          [clear, 0.42],
        ],
      },
    ],
    window: {
      radius: [5, 5],
      border: "rgb(139,139,139)",
      shadows: [
        { x: 0, y: 1, blur: 1, color: rgba(0, 0, 0, 0.28) },
        { x: 0, y: 4, blur: 10, color: rgba(0, 0, 0, 0.22) },
        { x: 0, y: 8, blur: 16, color: rgba(0, 0, 0, 0.14) },
      ],
      body: "#ffffff",
      paper: "#ffffff",
      well: "none",
    },
    bar: {
      kind: "lamps",
      height: 22,
      fill: [
        ["rgb(250,250,250)", 0],
        ["rgb(235,235,235)", 0.15],
        ["rgb(228,228,228)", 0.5],
        ["rgb(212,212,212)", 1],
      ],
      line: "rgb(157,158,158)",
      title: { font: LUCIDA, size: 13, weight: 600, color: "rgb(32,32,32)", shadow: rgba(255, 255, 255, 0.72) },
      lamps: { dir: "tiger", size: 18, x: 15, step: 21, gel: true },
    },
    heading: { font: LUCIDA, weight: 700 },
    body: LUCIDA,
    ink: "rgb(31,31,31)",
    muted: "#666666",
    rule: "hairline",
    ruleColor: "rgb(210,210,210)",
    faces: [],
  },
  "snow-leopard": {
    id: "snow-leopard",
    labelKey: "cmf_appearance_snow_leopard",
    desk: [
      {
        kind: "linear",
        angle: 180,
        stops: [
          ["rgb(36,12,44)", 0],
          ["rgb(129,50,113)", 0.12],
          ["rgb(196,94,174)", 0.26],
          ["rgb(184,104,184)", 0.4],
          ["rgb(138,74,156)", 0.6],
          ["rgb(90,42,104)", 0.8],
          ["rgb(42,14,52)", 1],
        ],
      },
      {
        kind: "radial",
        rx: 0.9,
        ry: 0.5,
        cx: 0.7,
        cy: 0.72,
        stops: [
          [rgba(40, 8, 48, 0.55), 0],
          [clear, 0.6],
        ],
      },
      {
        kind: "radial",
        rx: 0.4,
        ry: 0.2,
        cx: 0.55,
        cy: 0.48,
        stops: [
          [rgba(200, 90, 180, 0.22), 0],
          [clear, 0.65],
        ],
      },
      {
        kind: "radial",
        rx: 0.55,
        ry: 0.28,
        cx: 0.78,
        cy: 0.38,
        stops: [
          [rgba(180, 120, 220, 0.38), 0],
          [clear, 0.62],
        ],
      },
      {
        kind: "radial",
        rx: 0.7,
        ry: 0.32,
        cx: 0.28,
        cy: 0.14,
        stops: [
          [rgba(255, 220, 245, 0.45), 0],
          [clear, 0.58],
        ],
      },
      {
        kind: "radial",
        rx: 0.55,
        ry: 0.22,
        cx: 0.42,
        cy: 0.08,
        stops: [
          [rgba(255, 235, 250, 0.55), 0],
          [clear, 0.55],
        ],
      },
    ],
    window: {
      radius: [5, 5],
      border: "rgb(139,139,139)",
      shadows: [
        { x: 0, y: 1, blur: 1, color: rgba(0, 0, 0, 0.28) },
        { x: 0, y: 4, blur: 10, color: rgba(0, 0, 0, 0.22) },
        { x: 0, y: 8, blur: 16, color: rgba(0, 0, 0, 0.14) },
      ],
      body: "#ffffff",
      paper: "#ffffff",
      well: "none",
    },
    bar: {
      kind: "lamps",
      height: 22,
      fill: [
        ["rgb(226,226,226)", 0],
        ["rgb(208,208,208)", 0.08],
        ["rgb(198,198,198)", 0.5],
        ["rgb(188,188,188)", 1],
      ],
      line: "rgb(81,81,81)",
      title: { font: LUCIDA, size: 13, weight: 600, color: "rgb(32,32,32)", shadow: rgba(255, 255, 255, 0.72) },
      lamps: { dir: "snow-leopard", size: 18, x: 15, step: 21, gel: true },
    },
    heading: { font: LUCIDA, weight: 700 },
    body: LUCIDA,
    ink: "rgb(31,31,31)",
    muted: "#666666",
    rule: "hairline",
    ruleColor: "rgb(210,210,210)",
    faces: [],
  },
  lion: {
    id: "lion",
    labelKey: "cmf_appearance_lion",
    desk: [
      {
        kind: "linear",
        angle: 180,
        stops: [
          ["rgb(18,24,42)", 0],
          ["rgb(27,47,80)", 0.22],
          ["rgb(23,66,119)", 0.5],
          ["rgb(19,70,128)", 0.64],
          ["rgb(15,47,92)", 0.86],
          ["rgb(7,14,28)", 1],
        ],
      },
      {
        kind: "radial",
        rx: 0.5,
        ry: 0.4,
        cx: 0.85,
        cy: 0.2,
        stops: [
          [rgba(40, 70, 140, 0.35), 0],
          [clear, 0.7],
        ],
      },
      {
        kind: "radial",
        rx: 0.7,
        ry: 0.6,
        cx: 0.15,
        cy: 0.75,
        stops: [
          [rgba(30, 90, 160, 0.45), 0],
          [clear, 0.7],
        ],
      },
      {
        kind: "radial",
        rx: 0.48,
        ry: 0.2,
        cx: 0.52,
        cy: 0.45,
        stops: [
          [rgba(90, 120, 190, 0.35), 0],
          [clear, 0.75],
        ],
      },
      {
        kind: "radial",
        rx: 0.24,
        ry: 0.11,
        cx: 0.66,
        cy: 0.38,
        stops: [
          [rgba(130, 135, 190, 0.75), 0],
          [clear, 0.75],
        ],
      },
      {
        kind: "radial",
        rx: 0.24,
        ry: 0.11,
        cx: 0.31,
        cy: 0.55,
        stops: [
          [rgba(130, 135, 190, 0.75), 0],
          [clear, 0.75],
        ],
      },
      {
        kind: "radial",
        rx: 0.24,
        ry: 0.08,
        cx: 0.59,
        cy: 0.41,
        stops: [
          [rgba(210, 166, 164, 0.6), 0],
          [clear, 0.75],
        ],
      },
      {
        kind: "radial",
        rx: 0.24,
        ry: 0.08,
        cx: 0.37,
        cy: 0.51,
        stops: [
          [rgba(210, 166, 164, 0.65), 0],
          [clear, 0.75],
        ],
      },
      {
        kind: "radial",
        rx: 0.28,
        ry: 0.1,
        cx: 0.48,
        cy: 0.47,
        stops: [
          [rgba(255, 220, 180, 0.55), 0],
          [clear, 0.7],
        ],
      },
      {
        kind: "radial",
        rx: 0.13,
        ry: 0.09,
        cx: 0.47,
        cy: 0.46,
        stops: [
          ["rgb(255,244,228)", 0],
          [rgba(240, 208, 180, 0.8), 0.35],
          [clear, 1],
        ],
      },
    ],
    window: {
      radius: [4, 4],
      border: "rgb(105,105,105)",
      shadows: [
        { x: 0, y: 1, blur: 1, color: rgba(0, 0, 0, 0.22) },
        { x: 0, y: 3, blur: 8, color: rgba(0, 0, 0, 0.18) },
        { x: 0, y: 7, blur: 14, color: rgba(0, 0, 0, 0.12) },
      ],
      body: "#ffffff",
      paper: "#ffffff",
      well: "none",
    },
    bar: {
      kind: "lamps",
      height: 22,
      fill: [
        ["rgb(241,241,241)", 0],
        ["rgb(229,229,229)", 0.05],
        ["rgb(211,211,211)", 0.45],
        ["rgb(183,183,183)", 0.91],
        ["rgb(188,188,188)", 0.95],
      ],
      line: "rgb(105,105,105)",
      title: { font: LUCIDA, size: 13, weight: 600, color: "rgb(49,49,49)", shadow: rgba(255, 255, 255, 0.72) },
      lamps: { dir: "lion", size: 16, x: 14, step: 20, gel: true },
    },
    heading: { font: LUCIDA, weight: 700 },
    body: LUCIDA,
    ink: "rgb(31,31,31)",
    muted: "#666666",
    rule: "hairline",
    ruleColor: "rgb(210,210,210)",
    faces: [],
  },
  yosemite: {
    id: "yosemite",
    labelKey: "cmf_appearance_yosemite",
    desk: [
      {
        kind: "linear",
        angle: 180,
        stops: [
          ["rgb(244,196,180)", 0],
          ["rgb(235,176,164)", 0.1],
          ["rgb(212,162,148)", 0.22],
          ["rgb(185,139,116)", 0.34],
          ["rgb(140,117,111)", 0.5],
          ["rgb(84,88,96)", 0.68],
          ["rgb(58,64,76)", 0.86],
          ["rgb(74,81,92)", 1],
        ],
      },
      {
        kind: "radial",
        rx: 1.2,
        ry: 0.3,
        cx: 0.5,
        cy: 0.68,
        stops: [
          [rgba(28, 32, 42, 0.78), 0],
          [clear, 0.62],
        ],
      },
      {
        kind: "radial",
        rx: 0.8,
        ry: 0.18,
        cx: 0.78,
        cy: 0.48,
        stops: [
          [rgba(78, 62, 58, 0.5), 0],
          [clear, 0.7],
        ],
      },
      {
        kind: "radial",
        rx: 0.7,
        ry: 0.2,
        cx: 0.22,
        cy: 0.52,
        stops: [
          [rgba(90, 68, 60, 0.55), 0],
          [clear, 0.72],
        ],
      },
      {
        kind: "radial",
        rx: 0.45,
        ry: 0.16,
        cx: 0.72,
        cy: 0.4,
        stops: [
          [rgba(100, 78, 68, 0.45), 0],
          [clear, 0.68],
        ],
      },
      {
        kind: "radial",
        rx: 0.4,
        ry: 0.14,
        cx: 0.28,
        cy: 0.42,
        stops: [
          [rgba(120, 88, 72, 0.48), 0],
          [clear, 0.7],
        ],
      },
      {
        kind: "radial",
        rx: 0.7,
        ry: 0.28,
        cx: 0.5,
        cy: 0.06,
        stops: [
          [rgba(255, 220, 198, 0.72), 0],
          [clear, 0.55],
        ],
      },
      {
        kind: "radial",
        rx: 0.55,
        ry: 0.18,
        cx: 0.5,
        cy: 0,
        stops: [
          [rgba(255, 242, 228, 0.85), 0],
          [clear, 0.6],
        ],
      },
    ],
    window: {
      radius: [5, 5],
      border: rgba(0, 0, 0, 0.16),
      shadows: [
        { x: 0, y: 5, blur: 5, color: rgba(0, 0, 0, 0.18) },
        { x: 0, y: 8, blur: 15, color: rgba(0, 0, 0, 0.14) },
      ],
      body: "rgb(245,245,245)",
      paper: "#ffffff",
      well: "none",
    },
    bar: {
      kind: "lamps",
      height: 22,
      fill: [
        ["rgb(245,245,245)", 0],
        ["rgb(233,233,233)", 0.1],
        ["rgb(226,226,226)", 0.52],
        ["rgb(210,210,210)", 1],
      ],
      line: "rgb(175,175,175)",
      title: { font: HELVETICA_NEUE, size: 13, weight: 500, color: "rgb(54,54,54)" },
      lamps: { dir: "yosemite", size: 16, x: 14, step: 20, gel: false },
    },
    heading: { font: HELVETICA_NEUE, weight: 300 },
    body: HELVETICA_NEUE,
    ink: "rgb(36,36,36)",
    muted: "rgb(120,120,120)",
    rule: "hairline",
    ruleColor: "rgb(220,220,220)",
    faces: [],
  },
  "big-sur": {
    id: "big-sur",
    labelKey: "cmf_appearance_big_sur",
    desk: [
      {
        kind: "linear",
        angle: 145,
        stops: [
          ["rgb(74,46,114)", 0.12],
          ["rgb(52,91,158)", 0.42],
          ["rgb(26,136,196)", 0.52],
          ["rgb(18,58,112)", 0.78],
          ["rgb(12,40,80)", 1],
        ],
      },
      {
        kind: "radial",
        rx: 0.7,
        ry: 0.45,
        cx: 0.4,
        cy: 0.85,
        stops: [
          [rgba(12, 40, 90, 0.55), 0],
          [clear, 0.65],
        ],
      },
      {
        kind: "radial",
        rx: 0.4,
        ry: 0.3,
        cx: 0.52,
        cy: 0.48,
        stops: [
          [rgba(80, 160, 210, 0.42), 0],
          [clear, 0.7],
        ],
      },
      {
        kind: "radial",
        rx: 0.36,
        ry: 0.28,
        cx: 0.62,
        cy: 0.62,
        stops: [
          [rgba(255, 200, 140, 0.28), 0],
          [clear, 0.72],
        ],
      },
      {
        kind: "radial",
        rx: 0.48,
        ry: 0.36,
        cx: 0.08,
        cy: -0.02,
        stops: [
          ["rgb(255,107,138)", 0],
          ["rgb(237,83,114)", 0.22],
          ["rgb(185,70,115)", 0.4],
          [clear, 0.68],
        ],
      },
      {
        kind: "radial",
        rx: 0.55,
        ry: 0.4,
        cx: 0.88,
        cy: 0.08,
        stops: [
          ["rgb(255,215,176)", 0],
          ["rgb(250,147,118)", 0.32],
          [clear, 0.58],
        ],
      },
    ],
    window: {
      radius: [10, 10],
      border: rgba(0, 0, 0, 0.23),
      shadows: [{ x: 0, y: 18, blur: 42, color: rgba(0, 0, 0, 0.27) }],
      body: "rgb(247,241,241)",
      paper: "#ffffff",
      well: "none",
    },
    bar: {
      kind: "lamps",
      height: 29,
      fill: flat("rgb(251,245,245)"),
      line: null,
      title: { font: SF, size: 13, weight: 600, color: "rgb(36,36,36)" },
      lamps: { dir: "big-sur", size: 14, x: 14, step: 20, gel: false },
    },
    heading: { font: SF, weight: 600 },
    body: SF,
    ink: "rgb(36,36,36)",
    muted: "rgb(110,110,115)",
    rule: "hairline",
    ruleColor: "rgb(229,223,223)",
    faces: [],
  },
  "liquid-glass": {
    id: "liquid-glass",
    labelKey: "cmf_appearance_liquid_glass",
    desk: [
      {
        kind: "linear",
        angle: 148,
        stops: [
          ["rgb(246,249,251)", 0],
          ["rgb(226,234,240)", 0.38],
          ["rgb(213,222,230)", 0.62],
          ["rgb(232,236,232)", 1],
        ],
      },
      { kind: "grid", color: rgba(255, 255, 255, 0.42), every: 20 },
      {
        kind: "radial",
        rx: 0.8,
        ry: 0.5,
        cx: 0.5,
        cy: 1,
        stops: [
          [rgba(160, 180, 200, 0.22), 0],
          [clear, 0.55],
        ],
      },
      {
        kind: "radial",
        rx: 0.55,
        ry: 0.4,
        cx: 0.88,
        cy: 0.18,
        stops: [
          [rgba(190, 210, 230, 0.35), 0],
          [clear, 0.55],
        ],
      },
      {
        kind: "radial",
        rx: 0.7,
        ry: 0.45,
        cx: 0.12,
        cy: 0.08,
        stops: [
          [rgba(255, 255, 255, 0.55), 0],
          [clear, 0.42],
        ],
      },
    ],
    window: {
      radius: [24, 24],
      border: rgba(255, 255, 255, 0.7),
      shadows: [
        { x: 0, y: 8, blur: 15, color: rgba(0, 0, 0, 0.043) },
        { x: 0, y: 28, blur: 68, color: rgba(18, 28, 38, 0.1) },
      ],
      body: rgba(250, 252, 253, 0.92),
      paper: "#ffffff",
      well: "none",
    },
    bar: {
      kind: "lamps",
      height: 34,
      fill: [
        [rgba(255, 255, 255, 0.72), 0],
        [rgba(255, 255, 255, 0.28), 1],
      ],
      line: null,
      title: { font: SF, size: 13, weight: 700, color: rgba(16, 17, 20, 0.82) },
      lamps: { dir: "liquid-glass", size: 18, x: 15.5, step: 23, gel: false },
    },
    heading: { font: SF, weight: 600 },
    body: SF,
    ink: "rgb(16,17,20)",
    muted: "rgb(110,112,118)",
    rule: "hairline",
    ruleColor: rgba(16, 17, 20, 0.1),
    faces: [],
  },
  nextstep: {
    id: "nextstep",
    labelKey: "cmf_appearance_nextstep",
    desk: [
      { kind: "checker", a: "rgb(60,60,60)", b: "rgb(106,106,106)", cell: 1 },
      { kind: "hatch", color: rgba(0, 0, 0, 0.32), every: 4 },
    ],
    window: {
      radius: [0, 0],
      border: "#000000",
      shadows: [],
      body: "rgb(170,170,170)",
      paper: "#ffffff",
      well: "bevel",
    },
    bar: {
      kind: "nextstep",
      height: 23,
      fill: flat("#000000"),
      line: "#000000",
      title: { font: HELVETICA, size: 12, weight: 600, color: "#ffffff" },
    },
    heading: { font: HELVETICA, weight: 700 },
    body: HELVETICA,
    ink: "#000000",
    muted: "rgb(85,85,85)",
    rule: "groove",
    ruleColor: "rgb(85,85,85)",
    faces: [],
  },
};

/** The share sheet's list, in the desk's own order. */
export const CARD_APPEARANCES: readonly { readonly id: CardAppearanceId; readonly labelKey: StringKey }[] =
  CARD_APPEARANCE_IDS.map((id) => ({ id, labelKey: CARD_LOOKS[id].labelKey }));

/** The desk's art a card uses, keyed by its path under the desk's /assets/themes/. */
export type CardArt = ReadonlyMap<string, HTMLImageElement>;

/** Every piece of desk art the look draws. */
export function lookArt(look: CardLook): string[] {
  const paths: string[] = [];
  for (const layer of look.desk) if (layer.kind === "tile") paths.push(layer.src);
  if (look.window.paperTile) paths.push(look.window.paperTile.src);
  const lamps = look.bar.lamps;
  if (lamps) for (const name of ["close", "minimize", "zoom"]) paths.push(`${lamps.dir}/lamp-${name}.png`);
  if (look.bar.kind === "drawing")
    for (const name of ["close", "zoom", "collapse"]) paths.push(`drawing-board/frame-box-${name}.png`);
  return paths;
}

const loadImage = (url: string): Promise<HTMLImageElement | null> =>
  new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });

/**
 * Waits (briefly) for the appearance's faces and art. On the desk both come
 * from the desk itself; standalone they are absent, and the card falls back
 * to the next face in the desk's own stack and to drawn shapes.
 */
export async function loadCardArt(id: CardAppearanceId, timeoutMs = 2500): Promise<CardArt> {
  const look = CARD_LOOKS[id];
  const art = new Map<string, HTMLImageElement>();
  if (typeof document === "undefined") return art;
  const base = new URL("/assets/themes/", window.location.origin);
  const work = Promise.allSettled([
    ...look.faces.map((face) => document.fonts?.load(face, "Ag 永")),
    ...lookArt(look).map(async (path) => {
      const image = await loadImage(new URL(path, base).href);
      if (image) art.set(path, image);
    }),
  ]);
  await Promise.race([work, new Promise((resolve) => setTimeout(resolve, timeoutMs))]);
  return art;
}
