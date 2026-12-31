// Listing helpers: validation of model output, price extraction, offline fallback text.
// Self-contained (no relative imports) so it can be unit-tested directly.

export type Listing = {
  title_hi: string;
  title_en: string;
  description_hi: string;
  description_en: string;
  priceInr: number;
};

export type CraftCheck = {
  /** 0-100 confidence that the photo matches the claimed craft; null when no vision model ran. */
  score: number | null;
  flagged: boolean;
  reason: string;
  mode: "claude" | "skipped";
};

export const CRAFT_FLAG_THRESHOLD = 60;

/** Pull the first top-level JSON object out of a model reply (tolerates code fences / chatter). */
export function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

const str = (v: unknown, max: number): string | null =>
  typeof v === "string" && v.trim().length > 0 ? v.trim().slice(0, max) : null;

export function validateListing(o: unknown): Listing | null {
  if (!o || typeof o !== "object") return null;
  const r = o as Record<string, unknown>;
  const title_hi = str(r.title_hi, 120);
  const title_en = str(r.title_en, 120);
  const description_hi = str(r.description_hi, 1200);
  const description_en = str(r.description_en, 1200);
  let price = typeof r.priceInr === "number" ? r.priceInr : Number(r.priceInr ?? r.price_inr);
  if (!Number.isFinite(price) || price < 0) price = 0;
  if (!title_hi || !title_en || !description_hi || !description_en) return null;
  return { title_hi, title_en, description_hi, description_en, priceInr: Math.round(price) };
}

export function validateCraftCheck(o: unknown): CraftCheck | null {
  if (!o || typeof o !== "object") return null;
  const r = o as Record<string, unknown>;
  const score = Number(r.score);
  if (!Number.isFinite(score)) return null;
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const reason = str(r.reason, 300) ?? "";
  return { score: clamped, flagged: clamped < CRAFT_FLAG_THRESHOLD || r.photo_usable === false, reason, mode: "claude" };
}

/** Validate artisan-edited listing fields coming from the browser. */
export function validateEditedListing(o: unknown): Listing | null {
  const l = validateListing(o);
  if (!l || l.priceInr <= 0 || l.priceInr > 10_000_000) return null;
  return l;
}

const DEVANAGARI_DIGITS = "०१२३४५६७८९";
export function normalizeDigits(s: string): string {
  return s.replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)));
}

/* ---------------------- Hindi spoken numbers ("अठारह सौ" = 1800) ---------------------- */

/** Make spelling variants comparable: drop nukta, fold chandrabindu into anusvara, unify a few common variants. */
function foldHindi(s: string): string {
  return s
    .normalize("NFC")
    .replace(/\u093C/g, "") // nukta: ज़ -> ज, ढ़ -> ढ
    .replace(/\u0901/g, "\u0902") // ँ -> ं (पाँच = पांच)
    .toLowerCase();
}

const UNITS_RAW: [number, string[]][] = [
  [0, ["शून्य", "ज़ीरो"]], [1, ["एक"]], [2, ["दो"]], [3, ["तीन"]], [4, ["चार"]], [5, ["पाँच", "पांच"]],
  [6, ["छह", "छः", "छे", "छै"]], [7, ["सात"]], [8, ["आठ"]], [9, ["नौ"]], [10, ["दस"]], [11, ["ग्यारह"]],
  [12, ["बारह"]], [13, ["तेरह"]], [14, ["चौदह"]], [15, ["पंद्रह", "पन्द्रह"]], [16, ["सोलह"]], [17, ["सत्रह"]],
  [18, ["अठारह"]], [19, ["उन्नीस"]], [20, ["बीस"]], [21, ["इक्कीस"]], [22, ["बाईस"]], [23, ["तेईस"]],
  [24, ["चौबीस"]], [25, ["पच्चीस"]], [26, ["छब्बीस"]], [27, ["सत्ताईस"]], [28, ["अट्ठाईस", "अठाईस"]],
  [29, ["उनतीस"]], [30, ["तीस"]], [31, ["इकतीस"]], [32, ["बत्तीस"]], [33, ["तैंतीस", "तेंतीस"]],
  [34, ["चौंतीस", "चौतीस"]], [35, ["पैंतीस", "पैतीस"]], [36, ["छत्तीस"]], [37, ["सैंतीस", "सैतीस"]],
  [38, ["अड़तीस", "अठतीस"]], [39, ["उनतालीस", "उन्तालीस"]], [40, ["चालीस"]], [41, ["इकतालीस"]],
  [42, ["बयालीस"]], [43, ["तैंतालीस", "तिरतालीस"]], [44, ["चौवालीस", "चवालीस"]], [45, ["पैंतालीस", "पैंतालिस"]],
  [46, ["छियालीस"]], [47, ["सैंतालीस"]], [48, ["अड़तालीस"]], [49, ["उनचास", "उन्चास"]], [50, ["पचास"]],
  [51, ["इक्यावन"]], [52, ["बावन"]], [53, ["तिरपन", "तिरेपन"]], [54, ["चौवन", "चौअन"]], [55, ["पचपन"]],
  [56, ["छप्पन"]], [57, ["सत्तावन"]], [58, ["अट्ठावन", "अठावन"]], [59, ["उनसठ"]], [60, ["साठ"]],
  [61, ["इकसठ"]], [62, ["बासठ"]], [63, ["तिरसठ", "तिरेसठ"]], [64, ["चौंसठ", "चौसठ"]], [65, ["पैंसठ", "पैसठ"]],
  [66, ["छियासठ"]], [67, ["सड़सठ", "सरसठ"]], [68, ["अड़सठ"]], [69, ["उनहत्तर", "उनहतर"]], [70, ["सत्तर"]],
  [71, ["इकहत्तर"]], [72, ["बहत्तर"]], [73, ["तिहत्तर"]], [74, ["चौहत्तर"]], [75, ["पचहत्तर"]],
  [76, ["छिहत्तर"]], [77, ["सतहत्तर"]], [78, ["अठहत्तर"]], [79, ["उनासी", "उन्यासी"]], [80, ["अस्सी"]],
  [81, ["इक्यासी"]], [82, ["बयासी"]], [83, ["तिरासी"]], [84, ["चौरासी"]], [85, ["पचासी"]], [86, ["छियासी"]],
  [87, ["सत्तासी"]], [88, ["अट्ठासी", "अठासी"]], [89, ["नवासी"]], [90, ["नब्बे"]], [91, ["इक्यानवे"]],
  [92, ["बानवे"]], [93, ["तिरानवे"]], [94, ["चौरानवे"]], [95, ["पचानवे"]], [96, ["छियानवे"]],
  [97, ["सत्तानवे"]], [98, ["अट्ठानवे", "अठानवे"]], [99, ["निन्यानवे", "निन्यानबे"]],
];
const UNIT_WORDS = new Map<string, number>();
for (const [n, words] of UNITS_RAW) for (const w of words) UNIT_WORDS.set(foldHindi(w), n);

const MULTIPLIERS = new Map<string, number>(
  [["सौ", 100], ["सैकड़ा", 100], ["हज़ार", 1000], ["हजार", 1000], ["लाख", 100000]].map(([w, n]) => [foldHindi(w as string), n as number]),
);
// Fractions that only make sense in front of a multiplier: डेढ़ सौ = 150, ढाई हज़ार = 2500, सवा सौ = 125.
const FRACTIONS = new Map<string, number>(
  [["डेढ़", 1.5], ["ढाई", 2.5], ["सवा", 1.25]].map(([w, n]) => [foldHindi(w as string), n as number]),
);
const SADHE = foldHindi("साढ़े"); // साढ़े तीन सौ = 350

const RUPEE_WORDS = new Set(["रुपये", "रुपए", "रुपया", "रूपये", "रूपए", "रूपया", "रु", "रुपे", "rupees", "rupee", "rs", "inr"].map(foldHindi));
const PRICE_WORDS = new Set(["कीमत", "दाम", "मूल्य", "क़ीमत", "price", "rate", "रेट"].map(foldHindi));

/** Every Hindi number word the price parser understands (spelling-folded). The eval harness keeps a copy; a test keeps them in sync. */
export const HINDI_NUMBER_WORDS: string[] = [...UNIT_WORDS.keys(), ...MULTIPLIERS.keys(), ...FRACTIONS.keys(), SADHE];

type Tok = { w: string; num?: number; mult?: number; frac?: number; sadhe?: boolean };

function tokenize(text: string): Tok[] {
  return foldHindi(normalizeDigits(text))
    .replace(/[,।.!?;:()"'“”‘’-]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((w): Tok => {
      if (/^\d+$/.test(w)) return { w, num: Number(w) };
      if (UNIT_WORDS.has(w)) return { w, num: UNIT_WORDS.get(w) };
      if (MULTIPLIERS.has(w)) return { w, mult: MULTIPLIERS.get(w) };
      if (FRACTIONS.has(w)) return { w, frac: FRACTIONS.get(w) };
      if (w === SADHE) return { w, sadhe: true };
      return { w };
    });
}

/** Value of a run of number words, e.g. [दो, हज़ार, पाँच, सौ] = 2500. Returns null if the run is not a sensible number. */
function evalRun(run: Tok[]): number | null {
  let total = 0;
  let cur = 0;
  let curSet = false;
  let half = false;
  for (const t of run) {
    if (t.sadhe) {
      half = true;
    } else if (t.frac !== undefined) {
      cur += t.frac;
      curSet = true;
    } else if (t.num !== undefined) {
      cur += t.num + (half ? 0.5 : 0);
      half = false;
      curSet = true;
    } else if (t.mult !== undefined) {
      const base = curSet ? cur : 1;
      if (t.mult === 100) {
        cur = base * 100;
        curSet = true;
      } else {
        total += base * t.mult;
        cur = 0;
        curSet = false;
      }
    }
  }
  const v = total + cur;
  return Number.isFinite(v) && v > 0 && Number.isInteger(v) ? v : null;
}

/** Price spoken in words or mixed digits+words: "अठारह सौ रुपये", "कीमत दो हज़ार पाँच सौ", "डेढ़ सौ रुपए". */
export function extractSpokenPrice(transcript: string): number | null {
  const toks = tokenize(transcript);
  const isNum = (t: Tok) => t.num !== undefined || t.mult !== undefined || t.frac !== undefined || t.sadhe === true;
  let i = 0;
  while (i < toks.length) {
    if (!isNum(toks[i])) {
      i++;
      continue;
    }
    let j = i;
    while (j < toks.length && isNum(toks[j])) j++;
    const run = toks.slice(i, j);
    const after = toks[j]?.w;
    const before = [toks[i - 1]?.w, toks[i - 2]?.w];
    const priced = (after !== undefined && RUPEE_WORDS.has(after)) || before.some((w) => w !== undefined && PRICE_WORDS.has(w));
    // A lone small digit-less word like "दो" only counts when a rupee word follows; avoids "दो दिन" noise.
    const v = priced ? evalRun(run) : null;
    if (v !== null) return v;
    i = j;
  }
  return null;
}

/** Best-effort price from a transcript: "₹1800", "1,800 रुपये", "Rs 450", "१८०० रुपए", "अठारह सौ रुपये". */
export function extractPrice(transcript: string): number | null {
  const t = normalizeDigits(transcript);
  const tagged =
    t.match(/(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d+)?)/i) ?? t.match(/([\d,]+(?:\.\d+)?)\s*(?:रुपये|रुपए|रुपया|रु\.?|rupees?|rs\b)/i);
  const raw = tagged?.[1] ?? null;
  if (raw) {
    const n = Number(raw.replace(/,/g, ""));
    if (Number.isFinite(n) && n > 0) return Math.round(n);
  }
  return extractSpokenPrice(transcript);
}

/** Used when no LLM key is configured. Deliberately plain: it never invents facts. */
/**
 * Title for the no-AI fallback, taken from the artisan's own first phrase ("यह हाथ से बनी चिकनकारी कुर्ती है, ..." becomes
 * "हाथ से बनी चिकनकारी कुर्ती"). Returns null when that phrase is not a usable title (too short, or it is about price).
 * Nothing is added: the fallback must never claim more than the artisan said.
 */
export function titleFromTranscript(transcript: string): string | null {
  const first = (transcript.replace(/\s+/g, " ").trim().split(/[।,.!?\n]/)[0] ?? "").trim();
  const s = first
    .replace(/^(यह|ये|वह|वो|इसमें|यहाँ|यहां)\s+/, "")
    .replace(/\s+(है|हैं|था|थी|हूँ|हूं)$/, "")
    .trim();
  // Count base letters, not code units: Devanagari vowel signs and marks would make "हाँ" look like 3 characters.
  const letters = s.replace(/[\u0900-\u0903\u093A-\u094F\u0951-\u0957\s]/g, "").length;
  if (letters < 3 || /[0-9०-९]|रुपये|रुपए|रुपया|कीमत|दाम|मूल्य/.test(s)) return null;
  return s.length > 70 ? s.slice(0, 70).replace(/\s+\S*$/, "") + "…" : s;
}

export function fallbackListing(input: { transcript: string; craft: string; district: string; artisanName: string }): Listing {
  const { transcript, craft, district, artisanName } = input;
  const price = extractPrice(transcript) ?? 0;
  const cleaned = transcript.replace(/\s+/g, " ").trim();
  return {
    title_hi: titleFromTranscript(transcript) ?? craft,
    title_en: craft, // no translation without an AI key, and no "handmade" claim the artisan did not make
    description_hi: `${cleaned}\n\n${artisanName} द्वारा ${district} में बनाया गया।`,
    // No translation without an AI key, so English holds only facts from registration (never a developer note, never the Hindi text again).
    description_en: `Made by ${artisanName} in ${district}. Craft: ${craft}.`,
    priceInr: price,
  };
}
