// Pure helpers for the evaluation harness (tested in tests/eval.test.ts).

/** Normalise Hindi/English text for WER: lowercase, strip punctuation incl. danda, collapse spaces. */
export function normalize(s) {
  return s
    .toLowerCase()
    .replace(/[।|,.!?;:"'()\[\]{}\-–—_₹]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Word error rate = (substitutions + deletions + insertions) / reference words. */
export function wer(reference, hypothesis) {
  const r = normalize(reference).split(" ").filter(Boolean);
  const h = normalize(hypothesis).split(" ").filter(Boolean);
  if (r.length === 0) return h.length === 0 ? 0 : 1;
  const d = Array.from({ length: r.length + 1 }, (_, i) => [i, ...Array(h.length).fill(0)]);
  for (let j = 1; j <= h.length; j++) d[0][j] = j;
  for (let i = 1; i <= r.length; i++) {
    for (let j = 1; j <= h.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
    }
  }
  return d[r.length][h.length] / r.length;
}

export const median = (xs) => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/* ------------------------- number-agnostic WER, intervals, grouping ------------------------- */
import { HINDI_NUMBER_WORDS } from "./hindi-number-words.mjs";

const NUM_WORDS = new Set(HINDI_NUMBER_WORDS);
// Same spelling folding as the app's price parser, so "ज़" = "ज", "पाँच" = "पांच".
const fold = (w) => w.normalize("NFC").replace(/\u093C/g, "").replace(/\u0901/g, "\u0902");

/**
 * Replaces every run of number words/digits with one <NUM> token. Speech services may write "1800" or "अठारह सौ" for the same
 * spoken words; masking both lets WER measure the *other* words. Price correctness is scored separately (price accuracy).
 */
export function maskNumbers(s) {
  const out = [];
  for (const raw of normalize(s).split(" ").filter(Boolean)) {
    const w = fold(raw);
    const isNum = /^\d+$/.test(w) || NUM_WORDS.has(w);
    if (isNum) {
      if (out[out.length - 1] !== "<NUM>") out.push("<NUM>");
    } else out.push(w);
  }
  return out.join(" ");
}

/** WER after masking numbers on both sides. Always reported next to the raw WER. */
export const werNumberAgnostic = (reference, hypothesis) => wer(maskNumbers(reference).replace(/[<>]/g, ""), maskNumbers(hypothesis).replace(/[<>]/g, ""));

export const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** 95% Wilson score interval for k successes out of n. Honest about small samples (60 photos gives wide intervals). */
export function wilson(k, n, z = 1.96) {
  if (n === 0) return [null, null];
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)];
}

export function groupBy(rows, keyFn) {
  const m = new Map();
  for (const r of rows) {
    const k = keyFn(r) ?? "unspecified";
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return m;
}

/**
 * For each possible flag threshold, what share of genuine handmade photos would be wrongly flagged, and what share of machine-made
 * photos would be caught? `rows` = [{ handmade: boolean, score: number }]. The app flags when score < threshold.
 */
export function thresholdSweep(rows, thresholds = [40, 50, 60, 70, 80]) {
  const hand = rows.filter((r) => r.handmade);
  const mach = rows.filter((r) => !r.handmade);
  return thresholds.map((t) => ({
    threshold: t,
    falseFlagRate: hand.length ? hand.filter((r) => r.score < t).length / hand.length : null,
    catchRate: mach.length ? mach.filter((r) => r.score < t).length / mach.length : null,
  }));
}
