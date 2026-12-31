import test from "node:test";
import assert from "node:assert/strict";
import { titleFromTranscript, extractJson, extractPrice, fallbackListing, validateCraftCheck, validateEditedListing, validateListing } from "../lib/listing.ts";

test("extractPrice handles rupee formats and Devanagari digits", () => {
  assert.equal(extractPrice("कीमत ₹1,800 है"), 1800);
  assert.equal(extractPrice("यह १८०० रुपये का है"), 1800);
  assert.equal(extractPrice("price Rs 450 only"), 450);
  assert.equal(extractPrice("दाम 2500 रुपए"), 2500);
  assert.equal(extractPrice("बहुत सुंदर कुर्ता"), null);
});

test("extractJson tolerates fences and chatter", () => {
  assert.deepEqual(extractJson('Here:\n```json\n{"a":1}\n```'), { a: 1 });
  assert.equal(extractJson("no json"), null);
  assert.equal(extractJson("{broken"), null);
});

test("validateListing requires all texts and clamps price", () => {
  const ok = { title_hi: "क", title_en: "k", description_hi: "ख", description_en: "d", priceInr: "1200" };
  assert.equal(validateListing(ok)?.priceInr, 1200);
  assert.equal(validateListing({ ...ok, title_en: "" }), null);
  assert.equal(validateListing({ ...ok, priceInr: -5 })?.priceInr, 0);
  assert.equal(validateListing(null), null);
});

test("validateEditedListing rejects zero price", () => {
  const ok = { title_hi: "क", title_en: "k", description_hi: "ख", description_en: "d", priceInr: 0 };
  assert.equal(validateEditedListing(ok), null);
  assert.equal(validateEditedListing({ ...ok, priceInr: 10 })?.priceInr, 10);
});

test("craft check flags low scores and unusable photos", () => {
  assert.equal(validateCraftCheck({ score: 85, reason: "x" })?.flagged, false);
  assert.equal(validateCraftCheck({ score: 40, reason: "x" })?.flagged, true);
  assert.equal(validateCraftCheck({ score: 90, photo_usable: false })?.flagged, true);
  assert.equal(validateCraftCheck({ score: "abc" }), null);
});

test("fallback listing never invents facts", () => {
  const l = fallbackListing({ transcript: "हाथ की कढ़ाई, 900 रुपये", craft: "Chikankari", district: "Lucknow", artisanName: "Ramesh" });
  assert.equal(l.priceInr, 900);
  assert.ok(l.description_hi.includes("हाथ की कढ़ाई"));
  assert.ok(!/generation|years|award/i.test(l.description_en));
});

test("extractPrice reads Hindi spoken numbers", () => {
  const cases: [string, number][] = [
    ["कीमत अठारह सौ रुपये है", 1800],
    ["यह दो हज़ार पाँच सौ रुपए का है", 2500],
    ["डेढ़ सौ रुपये", 150],
    ["ढाई सौ रुपये का है", 250],
    ["सवा सौ रुपये", 125],
    ["साढ़े तीन सौ रुपये", 350],
    ["डेढ़ हज़ार रुपये", 1500],
    ["कीमत पच्चीस सौ", 2500],
    ["एक सौ पचास रुपये", 150],
    ["सौ रुपये में", 100],
    ["18 सौ रुपये", 1800],
    ["दाम बारह हजार", 12000],
    ["एक लाख दस हज़ार रुपये", 110000],
    ["निन्यानवे रुपये", 99],
    ["अड़तालीस रुपये", 48],
  ];
  for (const [text, want] of cases) assert.equal(extractPrice(text), want, text);
});

test("spoken-number parser does not invent a price", () => {
  assert.equal(extractPrice("मैंने दो दिन में बनाया"), null);
  assert.equal(extractPrice("तीन रंग का सुंदर कुर्ता"), null);
  assert.equal(extractPrice("सौ साल पुरानी कला है"), null);
});

test("fallback title uses the artisan's own first phrase and claims nothing extra", () => {
  assert.equal(titleFromTranscript("यह हाथ से बनी सफ़ेद चिकनकारी कुर्ती है, सूती कपड़े पर बारीक कढ़ाई है, कीमत अठारह सौ रुपये।"), "हाथ से बनी सफ़ेद चिकनकारी कुर्ती");
  assert.equal(titleFromTranscript("बनारसी सिल्क का दुपट्टा, हाथ से बुना हुआ, ज़री की बॉर्डर के साथ।"), "बनारसी सिल्क का दुपट्टा");
  assert.equal(titleFromTranscript("कीमत दो सौ रुपये है"), null, "a price phrase is not a title");
  assert.equal(titleFromTranscript("हाँ"), null, "too short to be a title");
  assert.equal(titleFromTranscript("कालीन है"), "कालीन", "a short real noun is still a title");
  const l = fallbackListing({ transcript: "पीतल का फूलदान है, कीमत साढ़े तीन सौ रुपये।", craft: "Brassware", district: "Moradabad", artisanName: "Imran" });
  assert.equal(l.title_hi, "पीतल का फूलदान");
  assert.equal(l.title_en, "Brassware");
  assert.ok(!/handmade|हस्तनिर्मित/.test(l.title_hi + l.title_en + l.description_hi.split("\n")[0]), "never adds a handmade claim the artisan did not make");
  assert.equal(l.priceInr, 350);
  assert.ok(!/AI key|translation/i.test(l.description_en), "no developer note in text that buyers see and that gets signed");
  assert.ok(!/[\u0900-\u097F]/.test(l.description_en), "English text never repeats the Hindi");
  assert.equal(l.description_en, "Made by Imran in Moradabad. Craft: Brassware.");
  const none = fallbackListing({ transcript: "कीमत सौ रुपये।", craft: "Pottery", district: "Khurja", artisanName: "S" });
  assert.equal(none.title_hi, "Pottery", "falls back to the craft name only");
});
