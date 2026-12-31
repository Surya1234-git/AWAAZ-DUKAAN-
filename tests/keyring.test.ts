import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, hashListing, keyId, sha256Hex, signRecord, verifyChain, type SignedRecord } from "../lib/crypto.ts";

const oldKey = generateKeyPair();
const newKey = generateKeyPair();
process.env.SIGNING_PUBLIC_KEY = newKey.publicKey;
process.env.SIGNING_SECRET_KEY = newKey.secretKey;
process.env.RETIRED_PUBLIC_KEYS = `${keyId(oldKey.publicKey)}:${oldKey.publicKey}`;
const { publicKeyForKeyId } = await import("../lib/keys.ts");

const listing = { title_hi: "क", title_en: "k", description_hi: "ख", description_en: "d", priceInr: 100 };
const mk = (sk: string, prev?: string): { record: SignedRecord; signature: string } => {
  const record: SignedRecord = {
    v: 1, productId: "p", artisanId: "A", artisanName: "n", artisanVerified: false, district: "d", craft: "c", title: "k",
    priceInr: 100, photoHash: "h", listingHash: hashListing(listing), signedAt: new Date().toISOString(), ...(prev ? { prev: sha256Hex(prev) } : {}),
  };
  return { record, signature: signRecord(record, sk) };
};

test("key ring resolves current, retired and unknown key ids", () => {
  assert.equal(publicKeyForKeyId(undefined), newKey.publicKey);
  assert.equal(publicKeyForKeyId(keyId(newKey.publicKey)), newKey.publicKey);
  assert.equal(publicKeyForKeyId(keyId(oldKey.publicKey)), oldKey.publicKey);
  assert.equal(publicKeyForKeyId("deadbeef0000"), newKey.publicKey); // unknown -> current (verification then fails honestly)
});

test("history signed before a key rotation still verifies through the key ring", () => {
  const v1 = { ...mk(oldKey.secretKey), listing, keyId: keyId(oldKey.publicKey) };
  const v2 = { ...mk(newKey.secretKey, v1.signature), listing, keyId: keyId(newKey.publicKey) };
  assert.equal(verifyChain({ current: v2, history: [v1], trustedPublicKey: newKey.publicKey, keyFor: publicKeyForKeyId }).ok, true);
  // Without the key ring, the old version cannot be verified (this is the rotation problem the ring solves).
  assert.equal(verifyChain({ current: v2, history: [v1], trustedPublicKey: newKey.publicKey }).ok, false);
});
