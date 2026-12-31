import { hashListing, sha256Hex, signRecord, type SignedRecord } from "./crypto";
import { currentKeyId, getKeys } from "./keys";
import type { Listing } from "./listing";
import type { Artisan } from "./types";

/** Builds a fresh signed record for the CURRENT listing and photo. Used on publish and again on every edit. */
export function signCurrent(input: { productId: string; artisan: Artisan; listing: Listing; imageBytes: Buffer; prevSignature?: string }): {
  record: SignedRecord;
  signature: string;
  keyId: string;
} {
  const { productId, artisan, listing, imageBytes, prevSignature } = input;
  const record: SignedRecord = {
    v: 1,
    productId,
    artisanId: artisan.id,
    artisanName: artisan.name,
    artisanVerified: artisan.verified,
    district: artisan.district,
    craft: artisan.craft,
    title: listing.title_en,
    priceInr: listing.priceInr,
    photoHash: sha256Hex(new Uint8Array(imageBytes)),
    listingHash: hashListing(listing),
    signedAt: new Date().toISOString(),
    ...(prevSignature ? { prev: sha256Hex(prevSignature) } : {}),
  };
  return { record, signature: signRecord(record, getKeys().secretKey), keyId: currentKeyId() };
}
