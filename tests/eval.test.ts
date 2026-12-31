import test from "node:test";
import assert from "node:assert/strict";
import { groupBy, maskNumbers, mean, median, normalize, thresholdSweep, werNumberAgnostic, wer, wilson } from "../scripts/eval-lib.mjs";
import { HINDI_NUMBER_WORDS as EVAL_WORDS } from "../scripts/hindi-number-words.mjs";
import { HINDI_NUMBER_WORDS } from "../lib/listing.ts";

test("wer is 0 for identical text, ignoring punctuation and case", () => {
  assert.equal(wer("यह कुर्ता है।", "यह कुर्ता है"), 0);
  assert.equal(wer("Hello World", "hello, world!"), 0);
});

test("wer counts substitutions, deletions, insertions", () => {
  assert.equal(wer("a b c d", "a x c d"), 0.25);
  assert.equal(wer("a b c d", "a b c"), 0.25);
  assert.equal(wer("a b", "a b c d"), 1);
});

test("normalize and median", () => {
  assert.equal(normalize("  नमस्ते,   दुनिया! "), "नमस्ते दुनिया");
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(median([]), null);
});

test("eval number words stay in sync with the app's price parser", () => {
  assert.deepEqual([...new Set(HINDI_NUMBER_WORDS)].sort(), [...EVAL_WORDS]);
});

test("number-agnostic WER ignores digits-vs-words but still counts other errors", () => {
  const ref = "कीमत अठारह सौ रुपये है";
  assert.ok(wer(ref, "कीमत 1800 रुपये है") > 0, "raw WER penalises the format difference");
  assert.equal(werNumberAgnostic(ref, "कीमत 1800 रुपये है"), 0);
  assert.ok(werNumberAgnostic(ref, "दाम 1800 रुपये है") > 0, "a real word error still counts");
  assert.equal(maskNumbers("डेढ़ हज़ार और दो सौ"), "<NUM> और <NUM>");
});

test("wilson interval is wide for small samples and sane at the edges", () => {
  const [lo0, hi0] = wilson(0, 10);
  assert.equal(lo0, 0);
  assert.ok(hi0 > 0.27 && hi0 < 0.29);
  const [lo, hi] = wilson(5, 10);
  assert.ok(lo > 0.23 && lo < 0.24 && hi > 0.76 && hi < 0.77);
  assert.deepEqual(wilson(0, 0), [null, null]);
  const [l2, h2] = wilson(50, 100);
  assert.ok(h2 - l2 < hi - lo, "more data, tighter interval");
});

test("threshold sweep trades false flags against catch rate", () => {
  const rows = [
    { handmade: true, score: 90 }, { handmade: true, score: 65 }, { handmade: true, score: 45 },
    { handmade: false, score: 20 }, { handmade: false, score: 55 }, { handmade: false, score: 75 },
  ];
  const t = Object.fromEntries(thresholdSweep(rows).map((r) => [r.threshold, r]));
  assert.equal(t[40].falseFlagRate, 0);
  assert.ok(Math.abs(t[60].falseFlagRate - 1 / 3) < 1e-9);
  assert.ok(Math.abs(t[60].catchRate - 2 / 3) < 1e-9);
  assert.ok(t[80].falseFlagRate > t[40].falseFlagRate && t[80].catchRate > t[40].catchRate);
});

test("groupBy and mean", () => {
  const g = groupBy([{ s: "a", v: 1 }, { s: "b", v: 2 }, { s: "a", v: 3 }, { v: 9 }], (r) => r.s);
  assert.equal(g.get("a").length, 2);
  assert.equal(g.get("unspecified").length, 1);
  assert.equal(mean([1, 2, 3]), 2);
  assert.equal(mean([]), null);
});
