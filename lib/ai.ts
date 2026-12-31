import {
  CRAFT_FLAG_THRESHOLD,
  extractJson,
  extractPrice,
  fallbackListing,
  validateCraftCheck,
  validateListing,
  type CraftCheck,
  type Listing,
} from "./listing";

export type SttResult = { text: string; engine: "sarvam" | "whisper"; ms: number };

export const aiStatus = () => ({
  stt: process.env.SARVAM_API_KEY ? "sarvam" : process.env.OPENAI_API_KEY ? "whisper" : "none",
  sttFallback: Boolean(process.env.SARVAM_API_KEY && process.env.OPENAI_API_KEY),
  llm: process.env.ANTHROPIC_API_KEY ? "claude" : "fallback",
});

/* ------------------------------ Speech to text ------------------------------ */

async function sarvamStt(audio: Blob, filename: string): Promise<string> {
  const fd = new FormData();
  fd.append("file", audio, filename);
  fd.append("model", process.env.SARVAM_STT_MODEL || "saaras:v4");
  fd.append("mode", "transcribe");
  fd.append("language_code", process.env.SARVAM_LANGUAGE || "hi-IN");
  // SARVAM_API_BASE exists only so tests can point this at a local mock; leave it unset in real use.
  const res = await fetch((process.env.SARVAM_API_BASE || "https://api.sarvam.ai").replace(/\/$/, "") + "/speech-to-text", {
    method: "POST",
    headers: { "api-subscription-key": process.env.SARVAM_API_KEY! },
    body: fd,
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`sarvam ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const json = (await res.json()) as { transcript?: string };
  return (json.transcript ?? "").trim();
}

async function whisperStt(audio: Blob, filename: string): Promise<string> {
  const fd = new FormData();
  fd.append("file", audio, filename);
  fd.append("model", "whisper-1");
  fd.append("language", "hi");
  const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: fd,
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`whisper ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const json = (await res.json()) as { text?: string };
  return (json.text ?? "").trim();
}

/** Sarvam first, Whisper as fallback. Returns null when no speech service is configured or all fail. */
export async function transcribe(audio: Blob, filename: string): Promise<SttResult | null> {
  const t0 = Date.now();
  if (process.env.SARVAM_API_KEY) {
    try {
      const text = await sarvamStt(audio, filename);
      if (text) return { text, engine: "sarvam", ms: Date.now() - t0 };
    } catch (e) {
      console.warn("[stt] sarvam failed, trying fallback:", (e as Error).message);
    }
  }
  if (process.env.OPENAI_API_KEY) {
    try {
      const text = await whisperStt(audio, filename);
      if (text) return { text, engine: "whisper", ms: Date.now() - t0 };
    } catch (e) {
      console.warn("[stt] whisper failed:", (e as Error).message);
    }
  }
  return null;
}

/* ------------------------------ Listing + craft check (Claude) ------------------------------ */

const SYSTEM = `You help Indian artisans sell their handmade products online.
You receive a transcript of the artisan speaking (usually Hindi, possibly a regional dialect), one photo of the product, and the craft the artisan says they practise.

Rules:
- Use ONLY facts present in the transcript. Never invent materials, family history, years of experience, awards or certifications.
- Write warm, simple language a buyer will understand. Hindi in Devanagari for the _hi fields, plain English for the _en fields.
- priceInr is the price in rupees as a number. If the artisan gave no price, use 0.
- Judge only whether the photo is consistent with the claimed craft. score is 0-100. Machine-made look-alikes, stock photos, screenshots or photos that do not show the product must score low. Set photo_usable to false if the photo is too dark, blurry or does not show a product.
- reason is one short plain-English sentence about what you saw.
Reply with ONLY a JSON object, no markdown, in exactly this shape:
{"listing":{"title_hi":"","title_en":"","description_hi":"","description_en":"","priceInr":0},"craft_check":{"score":0,"photo_usable":true,"reason":""}}`;

type ClaudeResponse = {
  content?: { type: string; text?: string }[];
  usage?: { input_tokens?: number; output_tokens?: number };
};

async function callClaude(
  messages: { role: "user" | "assistant"; content: unknown }[],
): Promise<{ text: string; inputTokens: number; outputTokens: number }> {
  // ANTHROPIC_API_BASE exists only so tests can point this at a local mock; leave it unset in real use.
  const res = await fetch((process.env.ANTHROPIC_API_BASE || "https://api.anthropic.com").replace(/\/$/, "") + "/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY!,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5",
      max_tokens: 1500,
      system: SYSTEM,
      messages,
    }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) throw new Error(`anthropic ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const json = (await res.json()) as ClaudeResponse;
  const text = (json.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
  return { text, inputTokens: json.usage?.input_tokens ?? 0, outputTokens: json.usage?.output_tokens ?? 0 };
}

export type ListingResult = {
  listing: Listing;
  craftCheck: CraftCheck;
  engine: "claude" | "fallback";
  ms: number;
  inputTokens?: number;
  outputTokens?: number;
};

export async function generateListing(input: {
  transcript: string;
  image: { bytes: Buffer; mime: string };
  craft: string;
  district: string;
  artisanName: string;
}): Promise<ListingResult> {
  const t0 = Date.now();
  const fallback = (): ListingResult => ({
    listing: fallbackListing(input),
    craftCheck: { score: null, flagged: true, reason: "No vision model configured; needs human review.", mode: "skipped" },
    engine: "fallback",
    ms: Date.now() - t0,
  });
  if (!process.env.ANTHROPIC_API_KEY) return fallback();

  const userContent = [
    {
      type: "image",
      source: { type: "base64", media_type: input.image.mime, data: input.image.bytes.toString("base64") },
    },
    {
      type: "text",
      text: `Claimed craft: ${input.craft}\nDistrict: ${input.district}\nArtisan: ${input.artisanName}\n\nTranscript of the artisan:\n"""${input.transcript}"""`,
    },
  ];

  let inputTokens = 0;
  let outputTokens = 0;
  const messages: { role: "user" | "assistant"; content: unknown }[] = [{ role: "user", content: userContent }];

  // One attempt plus one retry that tells the model what was wrong with its first reply.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await callClaude(messages);
      inputTokens += r.inputTokens;
      outputTokens += r.outputTokens;
      const parsed = extractJson(r.text) as { listing?: unknown; craft_check?: unknown } | null;
      const listing = validateListing(parsed?.listing);
      const check = validateCraftCheck(parsed?.craft_check);
      if (listing && check) {
        // The model sometimes misses a spoken price; our own parser reads Hindi number words reliably.
        if (listing.priceInr === 0) listing.priceInr = extractPrice(input.transcript) ?? 0;
        return { listing, craftCheck: check, engine: "claude", ms: Date.now() - t0, inputTokens, outputTokens };
      }
      messages.push({ role: "assistant", content: r.text || "{}" });
      messages.push({
        role: "user",
        content:
          "That reply was not valid. Return ONLY the JSON object with listing (title_hi, title_en, description_hi, description_en all non-empty strings, priceInr number) and craft_check (score 0-100, photo_usable boolean, reason string).",
      });
    } catch (e) {
      console.warn("[llm] claude call failed:", (e as Error).message);
      break;
    }
  }
  const fb = fallback();
  fb.craftCheck.reason = `AI check unavailable (flag threshold ${CRAFT_FLAG_THRESHOLD}); needs human review.`;
  return { ...fb, inputTokens, outputTokens };
}
