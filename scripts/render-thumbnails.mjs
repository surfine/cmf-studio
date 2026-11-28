// Renders the configurator's thumbnails with the studio itself: every choice
// the strips offer is opened as an outfit link on the built page, the page's
// own Export Views runs (Studio.stills, the same path as product photos), and
// the view the strip shows is trimmed to the device and saved as WebP under
// public/assets/thumbs/. Nothing here draws a picture; it only crops and scales
// what the renderer made.
//
//   npm run build && node scripts/render-thumbnails.mjs [--only <model>] [--force]
//
// Output names are what src/ui/thumbs.ts asks for; a missing file falls back
// to the finish's swatch in the UI, so the set can be regenerated piecemeal.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { MODELS, ACCESSORIES } = await import(join(root, "src/model/catalog.ts"));
const { defaultRecipe } = await import(join(root, "src/model/recipe.ts"));
const { encodeOutfit } = await import(join(root, "src/model/outfit.ts"));
const { thumbPath, THUMB_VIEW } = await import(join(root, "src/ui/thumbs.ts"));

const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : "";
const force = args.includes("--force");
const PORT = Number(process.env.CMF_THUMBS_PORT || 4347);
/** Thumbnail height in pixels: twice the tallest strip tile (96 CSS px), for 2x screens. */
const HEIGHT = 240;

/** Every picture the strips show, as [file, recipe, view]. */
function variants() {
  const list = [];
  for (const spec of MODELS) {
    if (only && spec.id !== only) continue;
    const view = THUMB_VIEW[spec.id] ?? "02-back";
    for (const [presetId, parts] of Object.entries(spec.presets)) {
      const base = defaultRecipe(spec.id);
      const recipe = { ...base, parts: { ...base.parts, ...parts } };
      list.push([thumbPath({ kind: "finish", model: spec.id, preset: presetId }), recipe, view]);
      for (const accessory of ACCESSORIES.filter((entry) => entry.fits.includes(spec.id))) {
        for (const finish of accessory.finishes) {
          const accessories = { [accessory.slot]: { id: accessory.id, finish: finish.id } };
          const file = thumbPath({
            kind: accessory.slot,
            model: spec.id,
            preset: presetId,
            accessory: accessory.id,
            finish: finish.id,
          });
          list.push([file, { ...recipe, accessories }, view]);
        }
      }
    }
  }
  return list;
}

const server = spawn("npx", ["vite", "preview", "--port", String(PORT), "--strictPort", "--host", "127.0.0.1"], {
  cwd: root,
  stdio: ["ignore", "pipe", "inherit"],
});
await new Promise((resolve, reject) => {
  server.stdout.on("data", (chunk) => String(chunk).includes(String(PORT)) && resolve());
  server.on("exit", (code) => reject(new Error(`vite preview exited (${code})`)));
});

const browser = await chromium.launch({ args: ["--use-angle=metal", "--ignore-gpu-blocklist"] });
const context = await browser.newContext({ viewport: { width: 1000, height: 900 }, acceptDownloads: true });
const page = await context.newPage();
let made = 0;
try {
  for (const [file, recipe, view] of variants()) {
    const out = join(root, "public", file);
    if (!force && existsSync(out)) continue;
    const started = Date.now();
    const code = encodeOutfit({ recipe, view });
    await page.goto(`http://127.0.0.1:${PORT}/?lang=en&outfit=${code}`);
    const exportViews = page.locator("[data-cmf-export-views]");
    await exportViews.and(page.locator(":not([disabled])")).waitFor({ timeout: 180_000 });
    await page
      .locator("[data-cmf-status]")
      .filter({ hasText: /Model updated|Drag the device/ })
      .waitFor({ timeout: 180_000 });
    const wanted = new Promise((resolve) => {
      page.on("download", async function pick(download) {
        if (!download.suggestedFilename().endsWith(`-${view}.png`)) return;
        page.off("download", pick);
        resolve(readFileSync(await download.path()));
      });
    });
    await exportViews.click();
    const png = await wanted;
    await page
      .locator("[data-cmf-status]")
      .filter({ hasText: /exported/i })
      .waitFor({ timeout: 180_000 });
    const webp = await page.evaluate(
      async ({ data, height }) => {
        const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
        const probe = new OffscreenCanvas(image.width, image.height);
        const context = probe.getContext("2d");
        context.drawImage(image, 0, 0);
        const { data: pixels } = context.getImageData(0, 0, image.width, image.height);
        // The studio's stills are transparent around the device; the Duo's viewer paints a white ground.
        const opaque = (pixels[3] ?? 0) > 248;
        const ground = (i) =>
          opaque
            ? (pixels[i] ?? 0) > 246 && (pixels[i + 1] ?? 0) > 246 && (pixels[i + 2] ?? 0) > 246
            : (pixels[i + 3] ?? 0) < 8;
        let [left, top, right, bottom] = [image.width, image.height, -1, -1];
        for (let y = 0; y < image.height; y += 1) {
          for (let x = 0; x < image.width; x += 1) {
            if (ground((y * image.width + x) * 4)) continue;
            left = Math.min(left, x);
            right = Math.max(right, x);
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);
          }
        }
        if (right < 0) throw new Error("the still is empty");
        const pad = Math.round((bottom - top) * 0.04);
        [left, top] = [Math.max(0, left - pad), Math.max(0, top - pad)];
        [right, bottom] = [Math.min(image.width - 1, right + pad), Math.min(image.height - 1, bottom + pad)];
        const scale = height / (bottom - top + 1);
        const canvas = new OffscreenCanvas(Math.round((right - left + 1) * scale), height);
        const out = canvas.getContext("2d");
        out.imageSmoothingQuality = "high";
        out.drawImage(image, left, top, right - left + 1, bottom - top + 1, 0, 0, canvas.width, canvas.height);
        const blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.86 });
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let text = "";
        for (const byte of bytes) text += String.fromCharCode(byte);
        return btoa(text);
      },
      { data: png.toString("base64"), height: HEIGHT },
    );
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, Buffer.from(webp, "base64"));
    made += 1;
    console.log(`${file}  ${Math.round((Date.now() - started) / 100) / 10}s`);
  }
} finally {
  await browser.close();
  server.kill();
}
console.log(`made ${made}`);
