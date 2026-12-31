// Provenance crypto: canonical JSON, SHA-256 hashing, Ed25519 sign/verify.
// Self-contained on purpose (no relative imports) so it can be unit-tested directly.
import nacl from "tweetnacl";
import { createHash } from "node:crypto";

export type ListingText = {
  title_hi: string;
  title_en: string;
  description_hi: string;
  description_en: string;
  priceInr: number;
};

export type SignedRecord = {
  v: 1;
  productId: string;
  artisanId: string;
  artisanName: string;
  artisanVerified: boolean;
  district: string;
  craft: string;
  title: string;
  priceInr: number;
  photoHash: string;
  listingHash: string;
  signedAt: string;
  /** SHA-256 of the previous version's signature. Present on edited records; links the versions into a chain. */
  prev?: string;
};

export type VerifyResult = {
  status: "verified" | "tampered";
  checks: { signature: boolean; photo: boolean; listing: boolean };
  reasons: string[];
};

/** Deterministic JSON: object keys sorted recursively, no whitespace. */
export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalize).join(",") + "]";
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalize(obj[k])).join(",") + "}";
}

export function sha256Hex(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

export const toB64 = (u8: Uint8Array): string => Buffer.from(u8).toString("base64");
export const fromB64 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "base64"));

export function generateKeyPair(): { publicKey: string; secretKey: string } {
  const kp = nacl.sign.keyPair();
  return { publicKey: toB64(kp.publicKey), secretKey: toB64(kp.secretKey) };
}

export function keyId(publicKeyB64: string): string {
  return sha256Hex(fromB64(publicKeyB64)).slice(0, 12);
}

export function hashListing(l: ListingText): string {
  return sha256Hex(
    canonicalize({
      title_hi: l.title_hi,
      title_en: l.title_en,
      description_hi: l.description_hi,
      description_en: l.description_en,
      priceInr: l.priceInr,
    }),
  );
}

export function signRecord(record: SignedRecord, secretKeyB64: string): string {
  const msg = new TextEncoder().encode(canonicalize(record));
  return toB64(nacl.sign.detached(msg, fromB64(secretKeyB64)));
}

export function verifySignature(record: SignedRecord, signatureB64: string, publicKeyB64: string): boolean {
  try {
    const msg = new TextEncoder().encode(canonicalize(record));
    return nacl.sign.detached.verify(msg, fromB64(signatureB64), fromB64(publicKeyB64));
  } catch {
    return false;
  }
}

/**
 * Re-derives everything from what is currently stored and checks it against the signed record.
 * `trustedPublicKey` must come from server config, never from the product row itself.
 */
export function verifyProduct(input: {
  record: SignedRecord;
  signature: string;
  trustedPublicKey: string;
  imageBytes: Uint8Array | null;
  listing: ListingText;
}): VerifyResult {
  const { record, signature, trustedPublicKey, imageBytes, listing } = input;
  const reasons: string[] = [];

  const signature_ok = verifySignature(record, signature, trustedPublicKey);
  if (!signature_ok) reasons.push("The signed record does not match its signature (record was changed after signing).");

  const photo_ok = imageBytes !== null && sha256Hex(imageBytes) === record.photoHash;
  if (!photo_ok) reasons.push("The product photo does not match the hash that was signed.");

  const listing_ok =
    hashListing(listing) === record.listingHash &&
    listing.priceInr === record.priceInr &&
    (listing.title_en === record.title || listing.title_hi === record.title);
  if (!listing_ok) reasons.push("The listing text or price does not match what was signed.");

  const status = signature_ok && photo_ok && listing_ok ? "verified" : "tampered";
  return { status, checks: { signature: signature_ok, photo: photo_ok, listing: listing_ok }, reasons };
}

export type SignedVersion = { record: SignedRecord; signature: string; listing?: ListingText; keyId?: string };

export type ChainResult = {
  ok: boolean;
  /** One row per earlier version, oldest first. */
  versions: { signedAt: string; title: string; priceInr: number; signatureOk: boolean; listingOk: boolean }[];
  reasons: string[];
};

/**
 * Checks the edit history. `history` holds earlier versions oldest-first; `current` is the live one.
 * Every version must carry a valid signature, and each record's `prev` must equal the hash of the signature before it,
 * so deleting, reordering or swapping a version breaks the chain and is detected.
 */
export function verifyChain(input: {
  current: SignedVersion;
  history: SignedVersion[];
  trustedPublicKey: string;
  /** Optional key-ring lookup so versions signed before a key rotation still verify. */
  keyFor?: (keyId?: string) => string;
}): ChainResult {
  const { current, history, trustedPublicKey, keyFor } = input;
  const reasons: string[] = [];
  const versions: ChainResult["versions"] = [];
  let expectedPrev: string | undefined = undefined;
  let ok = true;
  for (const [i, v] of history.entries()) {
    const signatureOk = verifySignature(v.record, v.signature, keyFor ? keyFor(v.keyId) : trustedPublicKey);
    const listingOk = v.listing ? hashListing(v.listing) === v.record.listingHash : true;
    if (!signatureOk) { ok = false; reasons.push(`Earlier version ${i + 1} has an invalid signature.`); }
    if (!listingOk) { ok = false; reasons.push(`Earlier version ${i + 1} text does not match what was signed.`); }
    if (v.record.prev !== expectedPrev) { ok = false; reasons.push(`Earlier version ${i + 1} is not linked to the one before it (history was altered).`); }
    versions.push({ signedAt: v.record.signedAt, title: v.record.title, priceInr: v.record.priceInr, signatureOk, listingOk });
    expectedPrev = sha256Hex(v.signature);
  }
  if (current.record.prev !== expectedPrev) {
    ok = false;
    reasons.push("The current version is not linked to its history (an earlier version was removed or changed).");
  }
  return { ok, versions, reasons };
}
