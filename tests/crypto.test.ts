import test from "node:test";
import assert from "node:assert/strict";
import { canonicalize, generateKeyPair, hashListing, sha256Hex, signRecord, verifyProduct, type SignedRecord } from "../lib/crypto.ts";

const listing = { title_hi: "कुर्ता", title_en: "Kurta", description_hi: "हाथ से बना", description_en: "Handmade", priceInr: 1800 };
const image = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);

function setup() {
  const kp = generateKeyPair();
  const record: SignedRecord = {
    v: 1, productId: "p1", artisanId: "ART-1", artisanName: "Ramesh", artisanVerified: true, district: "Lucknow",
    craft: "Chikankari", title: listing.title_en, priceInr: listing.priceInr, photoHash: sha256Hex(image),
    listingHash: hashListing(listing), signedAt: "2026-12-08T10:00:00.000Z",
  };
  return { kp, record, signature: signRecord(record, kp.secretKey) };
}

test("canonicalize sorts keys and is stable", () => {
  assert.equal(canonicalize({ b: 1, a: { d: 2, c: [3, { z: 1, y: 2 }] } }), '{"a":{"c":[3,{"y":2,"z":1}],"d":2},"b":1}');
});

test("untouched record verifies", () => {
  const { kp, record, signature } = setup();
  const r = verifyProduct({ record, signature, trustedPublicKey: kp.publicKey, imageBytes: image, listing });
  assert.equal(r.status, "verified");
});

test("changed price in record is detected", () => {
  const { kp, record, signature } = setup();
  const r = verifyProduct({ record: { ...record, priceInr: 18000 }, signature, trustedPublicKey: kp.publicKey, imageBytes: image, listing: { ...listing, priceInr: 18000 } });
  assert.equal(r.status, "tampered");
  assert.equal(r.checks.signature, false);
});

test("changed listing text with untouched record is detected", () => {
  const { kp, record, signature } = setup();
  const r = verifyProduct({ record, signature, trustedPublicKey: kp.publicKey, imageBytes: image, listing: { ...listing, description_en: "Machine made" } });
  assert.equal(r.status, "tampered");
  assert.equal(r.checks.listing, false);
});

test("altered photo is detected", () => {
  const { kp, record, signature } = setup();
  const bad = new Uint8Array(image);
  bad[3] ^= 0xff;
  const r = verifyProduct({ record, signature, trustedPublicKey: kp.publicKey, imageBytes: bad, listing });
  assert.equal(r.status, "tampered");
  assert.equal(r.checks.photo, false);
});

test("missing photo is tampered", () => {
  const { kp, record, signature } = setup();
  assert.equal(verifyProduct({ record, signature, trustedPublicKey: kp.publicKey, imageBytes: null, listing }).status, "tampered");
});

test("signature from a different key is rejected", () => {
  const { record, signature } = setup();
  const other = generateKeyPair();
  assert.equal(verifyProduct({ record, signature, trustedPublicKey: other.publicKey, imageBytes: image, listing }).status, "tampered");
});

import { verifyChain } from "../lib/crypto.ts";

function chainSetup() {
  const kp = generateKeyPair();
  const l1 = { ...listing, priceInr: 1800 };
  const l2 = { ...listing, priceInr: 2000 };
  const l3 = { ...listing, priceInr: 2200 };
  const mk = (l: typeof listing, prevSig: string | undefined, at: string) => {
    const record: SignedRecord = {
      v: 1, productId: "p1", artisanId: "ART-1", artisanName: "Ramesh", artisanVerified: true, district: "Lucknow",
      craft: "Chikankari", title: l.title_en, priceInr: l.priceInr, photoHash: sha256Hex(image), listingHash: hashListing(l),
      signedAt: at, ...(prevSig ? { prev: sha256Hex(prevSig) } : {}),
    };
    return { record, signature: signRecord(record, kp.secretKey), listing: l };
  };
  const v1 = mk(l1, undefined, "2026-12-01T00:00:00.000Z");
  const v2 = mk(l2, v1.signature, "2026-12-02T00:00:00.000Z");
  const v3 = mk(l3, v2.signature, "2026-12-03T00:00:00.000Z");
  return { kp, v1, v2, v3 };
}

test("edit chain: intact history verifies", () => {
  const { kp, v1, v2, v3 } = chainSetup();
  const r = verifyChain({ current: v3, history: [v1, v2], trustedPublicKey: kp.publicKey });
  assert.equal(r.ok, true);
  assert.equal(r.versions.length, 2);
  assert.equal(verifyChain({ current: v1, history: [], trustedPublicKey: kp.publicKey }).ok, true);
});

test("edit chain: removing a middle version is detected", () => {
  const { kp, v1, v3 } = chainSetup();
  assert.equal(verifyChain({ current: v3, history: [v1], trustedPublicKey: kp.publicKey }).ok, false);
});

test("edit chain: hiding all history is detected", () => {
  const { kp, v3 } = chainSetup();
  assert.equal(verifyChain({ current: v3, history: [], trustedPublicKey: kp.publicKey }).ok, false);
});

test("edit chain: reordered or forged history is detected", () => {
  const { kp, v1, v2, v3 } = chainSetup();
  assert.equal(verifyChain({ current: v3, history: [v2, v1], trustedPublicKey: kp.publicKey }).ok, false);
  const forged = { ...v1, record: { ...v1.record, priceInr: 1 } };
  assert.equal(verifyChain({ current: v3, history: [forged, v2], trustedPublicKey: kp.publicKey }).ok, false);
});
