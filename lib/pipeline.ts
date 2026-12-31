// The draft -> publish pipeline, shared by the web app (/api/draft, /api/publish) and the Telegram bot.
import { generateListing, transcribe } from "./ai";
import { validateEditedListing, type Listing } from "./listing";
import { signCurrent } from "./sign";
import { baseUrl, newId } from "./server";
import { getStore } from "./store";
import type { Artisan, Metrics, Product } from "./types";

export class PipelineError extends Error {
  constructor(
    public code: string,
    public status = 400,
    public hint?: string,
  ) {
    super(code);
  }
}

/**
 * The browser says what a file is; we do not take its word for it. Decode the bytes: they must be a real JPEG, PNG or WebP of
 * sane size. The detected format (not the claimed one) is what gets stored, served and shown to the vision model.
 */
export async function sniffImage(bytes: Buffer): Promise<{ mime: "image/jpeg" | "image/png" | "image/webp"; width: number; height: number }> {
  try {
    const sharp = (await import("sharp")).default;
    const m = await sharp(bytes, { limitInputPixels: 100_000_000 }).metadata(); // 100 MP cap blocks decompression bombs
    const mime = m.format === "jpeg" ? "image/jpeg" : m.format === "png" ? "image/png" : m.format === "webp" ? "image/webp" : null;
    if (!mime || !m.width || !m.height) throw new Error("unsupported format");
    return { mime, width: m.width, height: m.height };
  } catch {
    throw new PipelineError("image_invalid", 415, "not a valid JPEG, PNG or WebP photo");
  }
}

export type DraftResult = {
  draftId: string;
  transcript: string;
  listing: Product["listing"];
  craftCheck: Product["craftCheck"];
  metrics: Metrics;
};

/** audio (optional) + one photo + typed text (optional) -> private draft with listing and craft check. */
export async function createDraft(
  artisan: Artisan,
  input: { image: { bytes: Buffer; mime: string }; audio?: { blob: Blob; name: string }; typed?: string },
): Promise<DraftResult> {
  const t0 = Date.now();
  const sniffed = await sniffImage(input.image.bytes);
  input = { ...input, image: { bytes: input.image.bytes, mime: sniffed.mime } };
  let transcript = "";
  let sttEngine: Metrics["sttEngine"] = "typed";
  let sttMs = 0;
  if (input.audio && input.audio.blob.size > 0) {
    const stt = await transcribe(input.audio.blob, input.audio.name);
    if (stt) {
      transcript = stt.text;
      sttEngine = stt.engine;
      sttMs = stt.ms;
    }
  }
  if (!transcript && input.typed?.trim()) transcript = input.typed.trim().slice(0, 2000);
  if (!transcript) throw new PipelineError("no_transcript", 422, "type_description");

  const result = await generateListing({
    transcript,
    image: input.image,
    craft: artisan.craft,
    district: artisan.district,
    artisanName: artisan.name,
  });

  const id = newId();
  const product: Product = {
    id,
    artisanId: artisan.id,
    status: "draft",
    transcript,
    listing: result.listing,
    craftCheck: result.craftCheck,
    reviewStatus: result.craftCheck.flagged ? "needs_review" : "ok",
    imageMime: input.image.mime,
    metrics: {
      sttEngine,
      llmEngine: result.engine,
      sttMs,
      llmMs: result.ms,
      totalMs: Date.now() - t0,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
    },
    createdAt: new Date().toISOString(),
  };
  const store = getStore();
  await store.putImage(id, input.image.bytes, input.image.mime);
  await store.saveProduct(product);
  // Housekeeping: drop drafts nobody published after 7 days and unpublished products after 30 days (privacy by default).
  if (Math.random() < 0.05) store.purgeStale(7 * 86_400_000, 30 * 86_400_000).catch(() => {});
  return { draftId: id, transcript, listing: product.listing, craftCheck: product.craftCheck, metrics: product.metrics };
}

export type PublishResult = {
  productId: string;
  shopUrl: string;
  verifyUrl: string;
  storefrontUrl: string;
  tagUrl: string;
  needsReview: boolean;
};

/** Artisan-approved listing -> signed and public. `listing` is what the artisan approved (possibly edited). */
export async function publishDraft(artisan: Artisan, draftId: string, listing: unknown): Promise<PublishResult> {
  if (process.env.REQUIRE_VERIFIED_ARTISAN === "true" && !artisan.verified) throw new PipelineError("artisan_not_verified", 403);
  const store = getStore();
  const draft = await store.getProduct(draftId);
  if (!draft || draft.artisanId !== artisan.id) throw new PipelineError("draft_not_found", 404);
  if (draft.status !== "draft") throw new PipelineError("already_published", 409);

  const edited: Listing | null = validateEditedListing(listing);
  if (!edited) throw new PipelineError("invalid_listing", 400, "all texts required and price must be above 0");

  const image = await store.getImage(draftId);
  if (!image) throw new PipelineError("image_missing", 500);

  const { record, signature, keyId } = signCurrent({ productId: draft.id, artisan, listing: edited, imageBytes: image.bytes });
  await store.saveProduct({
    ...draft,
    status: "published",
    listing: edited,
    edited: JSON.stringify(edited) !== JSON.stringify(draft.listing),
    record,
    signature,
    keyId,
    publishedAt: record.signedAt,
  });

  const base = await baseUrl();
  return {
    productId: draft.id,
    shopUrl: `${base}/shop/${draft.id}`,
    verifyUrl: `${base}/verify/${draft.id}`,
    storefrontUrl: `${base}/s/${artisan.id}`,
    tagUrl: `${base}/tag/${draft.id}`,
    needsReview: draft.reviewStatus === "needs_review",
  };
}
