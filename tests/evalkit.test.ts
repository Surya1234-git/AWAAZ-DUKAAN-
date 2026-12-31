import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { extractPrice } from "../lib/listing.ts";

const kit = JSON.parse(fs.readFileSync(new URL("../eval/kit/sentences.json", import.meta.url), "utf8")) as {
  scripted: { id: string; craft: string; district: string; text: string; price: number | null }[];
  crafts: Record<string, string>;
};

test("every scripted sentence's ground-truth price matches the app's independent number parser", () => {
  for (const s of kit.scripted) assert.equal(extractPrice(s.text), s.price, `${s.id}: ${s.text}`);
});

test("kit covers every craft, mixes price styles, and has unique ids", () => {
  assert.equal(new Set(kit.scripted.map((s) => s.id)).size, kit.scripted.length);
  const crafts = new Set(kit.scripted.map((s) => s.craft));
  for (const c of Object.values(kit.crafts)) assert.ok(crafts.has(c), "no sentence for " + c);
  assert.ok(kit.scripted.some((s) => s.price === null), "needs a no-price sentence (the app must not invent one)");
  assert.ok(kit.scripted.some((s) => (s.price ?? 0) >= 100000), "needs a lakh-sized price");
  assert.ok(kit.scripted.some((s) => /साढ़े|डेढ़|सवा|ढाई/.test(s.text)), "needs fractional number words");
});
