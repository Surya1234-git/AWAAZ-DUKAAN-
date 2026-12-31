import { verifyChain, verifyProduct, type ChainResult, type VerifyResult } from "./crypto";
import { publicKeyForKeyId } from "./keys";
import { getStore } from "./store";
import type { Product } from "./types";

export type Verification = Omit<VerifyResult, "checks"> & {
  checks: VerifyResult["checks"] & { history: boolean };
  publicKey: string;
  chain: ChainResult;
};

/** Re-derives hashes from the stored photo and listing, checks the Ed25519 signature, and checks the edit-history chain. */
export async function verifyStored(p: Product): Promise<Verification | null> {
  if (p.status !== "published" || !p.record || !p.signature) return null;
  const img = await getStore().getImage(p.id);
  const publicKey = publicKeyForKeyId(p.keyId);
  const result = verifyProduct({
    record: p.record,
    signature: p.signature,
    trustedPublicKey: publicKey,
    imageBytes: img ? new Uint8Array(img.bytes) : null,
    listing: p.listing,
  });
  const chain = verifyChain({
    current: { record: p.record, signature: p.signature },
    history: (p.history ?? []).map((h) => ({ record: h.record, signature: h.signature, listing: h.listing, keyId: h.keyId })),
    trustedPublicKey: publicKey,
    keyFor: publicKeyForKeyId,
  });
  const reasons = [...result.reasons, ...chain.reasons];
  const status = result.status === "verified" && chain.ok ? "verified" : "tampered";
  return { status, checks: { ...result.checks, history: chain.ok }, reasons, publicKey, chain };
}
