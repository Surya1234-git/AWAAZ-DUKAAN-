// Checks the in-app photo coach against REAL photos, so its thresholds are tuned on data instead of synthetic images.
//
//   node --experimental-strip-types scripts/photo-coach-report.mjs                 uses eval/dataset.json (labelled craft photos)
//   node --experimental-strip-types scripts/photo-coach-report.mjs --dir ~/phone-photos     lists advice per file, to eyeball
//   (npm run eval:coach  does the first form)
//
// It uses the very same measuring code as the app (lib/photoCoach.ts), at the same 160px size, so the numbers carry over.
// What to look for: photos the cooperative labelled USABLE should rarely get advice (each one is a false alarm that nags an
// artisan for no reason), and photos labelled UNUSABLE should usually get advice. Adjust THRESHOLDS in lib/photoCoach.ts if not.
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { THRESHOLDS, coach, measureGray } from "../lib/photoCoach.ts";

const args = process.argv.slice(2);
const dirArg = args.includes("--dir") ? args[args.indexOf("--dir") + 1] : null;
const root = path.resolve("eval");
const pct = (k, n) => (n ? `${k}/${n} = ${((100 * k) / n).toFixed(0)}%` : "n/a");

async function measure(file) {
  const meta = await sharp(file).metadata();
  const { data, info } = await sharp(file).rotate().resize(160).greyscale().raw().toBuffer({ resolveWithObject: true });
  const m = measureGray(data, info.width, info.height);
  return { width: meta.width, height: meta.height, ...m };
}

if (dirArg) {
  const files = (await fs.readdir(dirArg)).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).sort();
  console.log("file".padEnd(34), "sharpness".padStart(10), "brightness".padStart(11), "  advice");
  for (const f of files) {
    try {
      const m = await measure(path.join(dirArg, f));
      console.log(f.slice(0, 33).padEnd(34), m.sharpness.toFixed(0).padStart(10), m.mean.toFixed(0).padStart(11), "  " + (coach(m).join(", ") || "none"));
    } catch (e) {
      console.log(f.padEnd(34), "unreadable:", e.message.slice(0, 50));
    }
  }
  console.log(`\nThresholds now: dark < ${THRESHOLDS.dark}, bright > ${THRESHOLDS.bright}, blurry < ${THRESHOLDS.blurry}, small < ${THRESHOLDS.minSide}px. Compare the numbers above with what you can see.`);
  process.exit(0);
}

const ds = JSON.parse(await fs.readFile(path.join(root, "dataset.json"), "utf8"));
const rows = [];
for (const c of ds.craft ?? []) {
  const kind = typeof c.handmade === "boolean" ? (c.handmade ? "handmade" : "machine") : c.label;
  if (!kind) continue;
  try {
    rows.push({ kind, image: c.image, ...(await measure(path.join(root, c.image))) });
  } catch {
    /* missing file: skip */
  }
}
if (!rows.length) { console.log("No craft photos found. Collect them with the eval kit first (npm run eval:init, then eval:scan), or use --dir."); process.exit(1); }
for (const r of rows) r.issues = coach(r);

console.log(`Photo coach advice on ${rows.length} labelled photos (thresholds: dark<${THRESHOLDS.dark}, bright>${THRESHOLDS.bright}, blurry<${THRESHOLDS.blurry}, small<${THRESHOLDS.minSide}px)\n`);
console.log("label".padEnd(12), "n".padStart(4), "any".padStart(6), "dark".padStart(6), "bright".padStart(7), "blurry".padStart(7), "small".padStart(6));
for (const kind of ["handmade", "machine", "borderline", "unusable"]) {
  const rs = rows.filter((r) => r.kind === kind);
  if (!rs.length) continue;
  const has = (i) => rs.filter((r) => r.issues.includes(i)).length;
  console.log(kind.padEnd(12), String(rs.length).padStart(4), String(rs.filter((r) => r.issues.length).length).padStart(6), String(has("dark")).padStart(6), String(has("bright")).padStart(7), String(has("blurry")).padStart(7), String(has("small")).padStart(6));
}
const usable = rows.filter((r) => r.kind !== "unusable");
const unusable = rows.filter((r) => r.kind === "unusable");
console.log(`\nFalse alarms (advice shown on a photo the cooperative labelled usable): ${pct(usable.filter((r) => r.issues.length).length, usable.length)}`);
console.log(`Unusable photos that got advice:                                        ${pct(unusable.filter((r) => r.issues.length).length, unusable.length)}`);

console.log("\nBlur threshold sweep (sharpness below the threshold = \"blurry\"):");
console.log("  threshold   false alarms on usable   unusable caught");
for (const t of [5, 10, 20, 40, 80, 150]) {
  const fa = usable.filter((r) => r.sharpness < t).length;
  const caught = unusable.filter((r) => r.sharpness < t || r.mean < THRESHOLDS.dark).length;
  console.log(`  ${String(t).padStart(9)}   ${pct(fa, usable.length).padStart(22)}   ${pct(caught, unusable.length).padStart(15)}`);
}
const worst = [...usable].sort((a, b) => a.sharpness - b.sharpness).slice(0, 5);
console.log("\nSoftest usable photos (look at these: are they really blurry?):");
for (const r of worst) console.log(`  sharpness ${r.sharpness.toFixed(0).padStart(5)}  brightness ${r.mean.toFixed(0).padStart(3)}  ${r.image}`);
console.log("\nCaveats: plain, textureless products (smooth brass, white pottery) score low on sharpness even when in focus, and clean white-backdrop photos can read as \"too bright\". If those dominate the false alarms, lower the blur threshold or raise the bright threshold in lib/photoCoach.ts.");
