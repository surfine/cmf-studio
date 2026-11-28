// Re-packages the served usdz as Apple-conformant USDZ: a zip whose entries are stored, not deflated. Apple's USD
// runtime refuses a compressed package ("compressed files are not supported"), so Quick Look, Xcode and RealityKit
// could not open the shipped models even though the studio's own loader reads them. Idempotent: a file already
// stored is left byte-identical: the zip is written with a fixed entry date, so a second run produces the same
// bytes. Run it once and commit the result.

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync, zipSync } from "three/examples/jsm/libs/fflate.module.js";

const assets = fileURLToPath(new URL("../public/assets/", import.meta.url));
for (const name of readdirSync(assets).filter((file) => file.endsWith(".usdz"))) {
  const path = join(assets, name);
  const before = readFileSync(path);
  const entries = unzipSync(new Uint8Array(before));
  const stored = zipSync(entries, { level: 0, mtime: new Date(1980, 0, 1) });
  const changed = stored.length !== before.length || !Buffer.from(stored).equals(before);
  if (changed) writeFileSync(path, stored);
  console.log(`${name}: ${changed ? "stored" : "already stored"} ${before.length} -> ${stored.length}`);
}
