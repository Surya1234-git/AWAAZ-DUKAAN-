#!/usr/bin/env node
// Evaluation harness. Runs real voice notes + photos through a running instance of the app and reports:
// Hindi word error rate (raw and number-agnostic, scripted vs natural speech separately), spoken-price accuracy,
// time to listing, tokens/cost per listing, and the craft check (accuracy, FALSE-FLAG RATE on genuine handmade work,
// machine-made catch rate, 95% intervals, and a flag-threshold sweep).
//
//   1. Start the app (npm run dev) with real API keys.
//   2. Collect data with the kit: see eval/kit/README.md  (node scripts/eval-kit.mjs init | scan | check)
//   3. node scripts/eval.mjs [--base http://localhost:3000] [--allow-unlabelled]
//
// Nothing is estimated: every number printed comes from your own run. Results are also saved to eval/results-<time>.json.
import fs from "node:fs/promises";
import path from "node:path";
import { groupBy, mean, median, thresholdSweep, werNumberAgnostic, wer, wilson } from "./eval-lib.mjs";

const args = process.argv.slice(2);
const base = (args[args.indexOf("--base") + 1] || "http://localhost:3000").replace(/\/$/, "");
const allowUnlabelled = args.includes("--allow-unlabelled");
const root = path.resolve("eval");
const mime = { ".webm": "audio/webm", ".m4a": "audio/mp4", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".oga": "audio/ogg", ".opus": "audio/ogg", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
const ext = (f) => path.extname(f).toLowerCase().replace(".", "") || "?";
const typeOf = (f) => mime[path.extname(f).toLowerCase()] || "application/octet-stream";

async function file(rel) {
  const p = path.join(root, rel);
  return new File([await fs.readFile(p)], path.basename(p), { type: typeOf(p) });
}

// The app limits registrations (10/hour/IP) and drafts (30/hour/artisan), so reuse one artisan per craft and rotate before the cap.
const sessions = new Map();
async function session(craft, district = "Lucknow") {
  const key = craft; // district does not affect the pipeline, and one artisan per craft keeps registrations low
  let s = sessions.get(key);
  if (!s || s.used >= 25) {
    const res = await fetch(`${base}/api/artisans`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Eval Artisan", district, craft, phone: "9800000000" }),
    });
    if (res.status === 429) throw new Error("Registration is rate limited (10/hour per IP). Restart the LOCAL dev server with REGISTER_LIMIT_PER_HOUR=200 (the eval needs one artisan per craft), then rerun.");
    if (!res.ok) throw new Error("register failed: " + (await res.text()));
    const { artisan, token } = await res.json();
    s = { headers: { "x-artisan-id": artisan.id, "x-artisan-token": token }, used: 0 };
    sessions.set(key, s);
  }
  s.used++;
  return s.headers;
}

const dataset = JSON.parse(await fs.readFile(path.join(root, "dataset.json"), "utf8"));
const health = await (await fetch(`${base}/api/health`)).json();
console.log("Server:", JSON.stringify(health), "\n");
if (health.ai?.stt === "none" || health.ai?.llm === "fallback") {
  console.log("⚠ The server reports missing AI keys (stt=" + health.ai?.stt + ", llm=" + health.ai?.llm + "). Results will NOT reflect the real pipeline.\n");
}

const inPrice = Number(process.env.PRICE_IN_PER_MTOK_INR || 0);
const outPrice = Number(process.env.PRICE_OUT_PER_MTOK_INR || 0);
const skipped = [];
const hasRef = (r) => typeof r === "string" && r.trim() !== "" && r.trim().toUpperCase() !== "TODO";

/* ---------- Part 1: voice notes -> WER, price accuracy, time, tokens ---------- */
const rows = [];
for (const item of dataset.voice ?? []) {
  let audio, image;
  try {
    audio = await file(item.audio);
    image = await file(item.image);
  } catch {
    skipped.push(`${item.audio} (file missing)`);
    continue;
  }
  const headers = await session(item.craft ?? "Chikankari embroidery", item.district ?? "Lucknow");
  const fd = new FormData();
  fd.append("audio", audio);
  fd.append("image", image);
  const t0 = Date.now();
  const res = await fetch(`${base}/api/draft`, { method: "POST", headers, body: fd });
  const wall = Date.now() - t0;
  const out = await res.json();
  if (!res.ok) {
    console.log(`✗ ${item.audio}: ${out.error}`);
    rows.push({ id: item.id ?? item.audio, set: item.set ?? "unspecified", env: item.environment, format: ext(item.audio), failed: out.error });
    continue;
  }
  const reference = hasRef(item.reference) ? item.reference : null;
  const hasPrice = reference !== null && (typeof item.price === "number" || item.price === null); // "TODO" = not transcribed yet: not scored
  const expectedPrice = hasPrice ? (item.price ?? 0) : null; // null in the dataset = "no price was spoken": the app must return 0, never invent one
  const gotPrice = out.listing?.priceInr ?? 0;
  const cost = inPrice || outPrice ? ((out.metrics.inputTokens ?? 0) * inPrice + (out.metrics.outputTokens ?? 0) * outPrice) / 1e6 : null;
  const row = {
    id: item.id ?? item.audio,
    set: item.set ?? "unspecified",
    env: item.environment,
    dialect: item.dialect,
    format: ext(item.audio),
    transcript: out.transcript,
    reference,
    wer: reference ? wer(reference, out.transcript) : null,
    werNum: reference ? werNumberAgnostic(reference, out.transcript) : null,
    expectedPrice,
    gotPrice,
    priceOk: hasPrice ? gotPrice === expectedPrice : null,
    wall,
    in: out.metrics.inputTokens ?? 0,
    out: out.metrics.outputTokens ?? 0,
    cost,
    engine: out.metrics.sttEngine,
  };
  rows.push(row);
  console.log(`✓ ${row.id}  WER=${row.wer === null ? "n/a" : (row.wer * 100).toFixed(1) + "%"} (numbers masked ${row.werNum === null ? "n/a" : (row.werNum * 100).toFixed(1) + "%"})  price ${row.priceOk === null ? "n/a" : row.priceOk ? "✓" : `✗ expected ${expectedPrice} got ${gotPrice}`}  ${wall} ms  ${out.metrics.sttEngine}/${out.metrics.llmEngine}`);
}

/* ---------- Part 2: craft check (labelled by a cooperative member) ---------- */
const craftRows = [];
let unlabelled = 0;
for (const item of dataset.craft ?? []) {
  const boolLabel = typeof item.handmade === "boolean";
  const kind = boolLabel ? (item.handmade ? "handmade" : "machine") : item.label; // "borderline" | "unusable" are reported separately
  if (!kind) { skipped.push(`${item.image} (no label)`); continue; }
  if (boolLabel && !item.labelledBy && !allowUnlabelled) { unlabelled++; skipped.push(`${item.image} (no labelledBy: labels must come from a cooperative member)`); continue; }
  let image;
  try { image = await file(item.image); } catch { skipped.push(`${item.image} (file missing)`); continue; }
  const headers = await session(item.craft, item.district ?? "Lucknow");
  const fd = new FormData();
  fd.append("image", image);
  fd.append("text", item.text ?? `यह ${item.craft} है। कीमत 1000 रुपये।`);
  const res = await fetch(`${base}/api/draft`, { method: "POST", headers, body: fd });
  const out = await res.json();
  if (!res.ok) { console.log(`✗ ${item.image}: ${out.error}`); continue; }
  craftRows.push({ image: item.image, craft: item.craft, kind, handmade: kind === "handmade" ? true : kind === "machine" ? false : null, flagged: out.craftCheck.flagged, score: out.craftCheck.score, mode: out.craftCheck.mode, reason: out.craftCheck.reason, labelledBy: item.labelledBy });
}

/* ---------- Report ---------- */
const pct = (x, d = 1) => (x === null || x === undefined ? "n/a" : (x * 100).toFixed(d) + "%");
const num = (x, d = 1) => (x === null || x === undefined ? "n/a" : x.toFixed(d));
const ci = (k, n) => { const [lo, hi] = wilson(k, n); return n ? `${k}/${n} = ${pct(k / n)} (95% CI ${pct(lo)} to ${pct(hi)})` : "no data"; };
const ok = rows.filter((r) => !r.failed);
const summary = { base, health, when: new Date().toISOString(), voice: {}, craft: {}, skipped };

console.log("\n===== RESULTS (paste these into the README / deck) =====");
console.log(`Voice notes run: ${ok.length}${rows.length - ok.length ? ` (${rows.length - ok.length} failed)` : ""}`);
for (const [set, rs] of groupBy(ok, (r) => r.set)) {
  const raw = rs.map((r) => r.wer).filter((x) => x !== null);
  const masked = rs.map((r) => r.werNum).filter((x) => x !== null);
  const pr = rs.filter((r) => r.priceOk !== null);
  const label = set === "scripted" ? "scripted (read aloud: an UPPER BOUND, easier than real speech)" : set === "natural" ? "natural (unscripted speech: the number to quote)" : set;
  console.log(`\n  [${label}]  n=${rs.length}`);
  console.log(`    WER raw:             mean ${pct(mean(raw))}, median ${pct(median(raw))}  (n=${raw.length})`);
  console.log(`    WER numbers masked:  mean ${pct(mean(masked))}, median ${pct(median(masked))}  (ignores "1800" vs "अठारह सौ")`);
  console.log(`    Price accuracy:      ${ci(pr.filter((r) => r.priceOk).length, pr.length)}`);
  summary.voice[set] = { n: rs.length, werMean: mean(raw), werMedian: median(raw), werMaskedMean: mean(masked), werMaskedMedian: median(masked), priceCorrect: pr.filter((r) => r.priceOk).length, priceN: pr.length };
}
const byFormat = groupBy(ok.filter((r) => r.wer !== null), (r) => r.format);
if (byFormat.size > 1) {
  console.log("\n  By audio format (mean raw WER):  " + [...byFormat].map(([f, rs]) => `${f} ${pct(mean(rs.map((r) => r.wer)))} (n=${rs.length})`).join("   "));
}
const byEnv = groupBy(ok.filter((r) => r.wer !== null && r.env), (r) => r.env);
if (byEnv.size > 1) console.log("  By environment (mean raw WER):   " + [...byEnv].map(([e, rs]) => `${e} ${pct(mean(rs.map((r) => r.wer)))} (n=${rs.length})`).join("   "));
const priceMisses = ok.filter((r) => r.priceOk === false);
if (priceMisses.length) {
  console.log("\n  Price misses (look at these first):");
  for (const r of priceMisses.slice(0, 10)) console.log(`    ${r.id}: expected ${r.expectedPrice}, got ${r.gotPrice}  | heard: ${r.transcript}`);
}
console.log(`\n  Median time to listing:     ${num(median(ok.map((r) => r.wall)) / 1000)} s (upload + speech + LLM, excludes human review)`);
console.log(`  Median tokens per listing:  in ${num(median(ok.map((r) => r.in)), 0)} / out ${num(median(ok.map((r) => r.out)), 0)}`);
const costs = ok.map((r) => r.cost).filter((x) => x !== null);
console.log(`  Median AI cost per listing: ${costs.length ? "₹" + num(median(costs), 2) : "set PRICE_IN_PER_MTOK_INR and PRICE_OUT_PER_MTOK_INR (₹ per million tokens) to compute"}`);
summary.voice.timing = { medianSeconds: median(ok.map((r) => r.wall)) / 1000, medianTokensIn: median(ok.map((r) => r.in)), medianTokensOut: median(ok.map((r) => r.out)), medianCostInr: costs.length ? median(costs) : null };

if (craftRows.length) {
  const hand = craftRows.filter((r) => r.kind === "handmade");
  const mach = craftRows.filter((r) => r.kind === "machine");
  const border = craftRows.filter((r) => r.kind === "borderline");
  const unus = craftRows.filter((r) => r.kind === "unusable");
  const falseFlags = hand.filter((r) => r.flagged).length;
  const caught = mach.filter((r) => r.flagged).length;
  console.log(`\nCraft check (labels by: ${[...new Set(craftRows.map((r) => r.labelledBy).filter(Boolean))].join("; ") || "UNLABELLED (--allow-unlabelled)"})`);
  console.log(`  Genuine handmade wrongly flagged:  ${ci(falseFlags, hand.length)}   <- the fairness number: each one is a real artisan sent to review`);
  console.log(`  Machine-made correctly flagged:    ${ci(caught, mach.length)}`);
  if (hand.length + mach.length) console.log(`  Overall accuracy:                  ${ci(hand.length - falseFlags + caught, hand.length + mach.length)}`);
  if (border.length) console.log(`  Borderline photos flagged:         ${border.filter((r) => r.flagged).length}/${border.length} (not counted in accuracy)`);
  if (unus.length) console.log(`  Unusable photos (dark/blurry) flagged: ${ci(unus.filter((r) => r.flagged).length, unus.length)}`);
  const perCraft = groupBy(hand, (r) => r.craft);
  if (perCraft.size > 1) console.log("  False-flag rate per craft:         " + [...perCraft].map(([c, rs]) => `${c} ${rs.filter((r) => r.flagged).length}/${rs.length}`).join("   "));
  const scored = [...hand, ...mach].filter((r) => typeof r.score === "number");
  if (scored.length >= 10) {
    console.log(`  Flag-threshold sweep (the app flags below 60; scores only, ignores "photo unusable"):`);
    console.log("    threshold   handmade wrongly flagged   machine-made caught");
    for (const t of thresholdSweep(scored)) console.log(`    ${String(t.threshold).padStart(9)}   ${pct(t.falseFlagRate).padStart(24)}   ${pct(t.catchRate).padStart(19)}`);
    summary.craft.sweep = thresholdSweep(scored);
  }
  if (craftRows.some((r) => r.mode !== "claude")) console.log("  ⚠ Some checks did not run on Claude (mode: " + [...new Set(craftRows.map((r) => r.mode))].join(", ") + "). Those results are meaningless.");
  summary.craft = { ...summary.craft, handmadeN: hand.length, falseFlags, machineN: mach.length, caught, borderlineN: border.length, unusableN: unus.length };
}

if (skipped.length) {
  console.log(`\nSkipped ${skipped.length} item(s):`);
  for (const s of skipped.slice(0, 15)) console.log("  - " + s);
  if (skipped.length > 15) console.log(`  … and ${skipped.length - 15} more`);
}
if (unlabelled) console.log(`\n${unlabelled} craft photo(s) were skipped for having no labelledBy. Labels must come from a cooperative member (or rerun with --allow-unlabelled for a dry run).`);

const outFile = path.join(root, `results-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
await fs.writeFile(outFile, JSON.stringify({ summary, voice: rows, craft: craftRows }, null, 2));
console.log(`\nSaved: ${path.relative(process.cwd(), outFile)}`);
