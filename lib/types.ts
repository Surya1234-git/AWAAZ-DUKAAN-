import type { CraftCheck, Listing } from "./listing";
import type { SignedRecord } from "./crypto";

export type Artisan = {
  id: string;
  name: string;
  district: string;
  craft: string;
  phone: string; // digits only, with country code, used for the WhatsApp order link
  upiId?: string; // optional UPI ID (VPA) for the pay button. Public on the shop page.
  verified: boolean;
  verifiedBy?: string;
  tokenHash: string;
  createdAt: string;
  /** Telegram bot link. Only the artisan's own chat can create drafts through the bot. */
  tg?: {
    chatId?: number;
    linkCode?: string;
    linkExpires?: number;
    lastUpdateId?: number;
    pending?: { photoId?: string; audioId?: string; text?: string; at: number };
  };
};

export type PublicArtisan = Omit<Artisan, "tokenHash" | "tg">;

export type Stats = { views: number; taps: number };

export type HistoryEntry = {
  record: SignedRecord;
  signature: string;
  keyId?: string;
  listing: Listing;
};

export type Report = {
  id: string;
  productId: string;
  reason: "machine_made" | "wrong_price" | "fake_artisan" | "photo_not_theirs" | "other";
  note: string;
  status: "open" | "dismissed" | "actioned";
  createdAt: string;
};

export type Metrics = {
  sttEngine: "sarvam" | "whisper" | "typed";
  llmEngine: "claude" | "fallback";
  sttMs: number;
  llmMs: number;
  totalMs: number;
  inputTokens?: number;
  outputTokens?: number;
};

export type Product = {
  id: string;
  artisanId: string;
  status: "draft" | "published" | "unpublished";
  transcript: string;
  listing: Listing;
  craftCheck: CraftCheck;
  reviewStatus: "ok" | "needs_review" | "reviewed";
  metrics: Metrics;
  imageMime: string;
  record?: SignedRecord;
  signature?: string;
  keyId?: string;
  edited?: boolean;
  /** Number of times the artisan edited and re-signed after first publishing. */
  revision?: number;
  unpublishedAt?: string;
  /** Earlier signed versions, oldest first. Each edit moves the previous version here. */
  history?: HistoryEntry[];
  createdAt: string;
  publishedAt?: string;
  /** Only used by the live tamper demo, so it can be reverted. */
  demo?: { originalPrice?: number; photoFlipped?: boolean };
};

export const toPublicArtisan = (a: Artisan): PublicArtisan => {
  const { tokenHash: _omit, tg: _tg, ...rest } = a;
  void _omit;
  void _tg;
  return rest;
};
