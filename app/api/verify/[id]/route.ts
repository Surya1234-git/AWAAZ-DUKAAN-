import { isSafeId, getStore } from "@/lib/store";
import { json } from "@/lib/server";
import { verifyStored } from "@/lib/verify";
import { keyId } from "@/lib/crypto";

// Public proof bundle. Anyone can re-check it with any Ed25519 library:
// message = canonical JSON of `record` (sorted keys, no whitespace), key = publicKey, signature = base64.
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!isSafeId(id)) return json({ error: "not_found" }, 404);
  const p = await getStore().getProduct(id);
  if (!p || p.status !== "published" || !p.record) return json({ error: "not_found" }, 404);
  const v = await verifyStored(p);
  return json({
    status: v?.status,
    checks: v?.checks,
    reasons: v?.reasons,
    record: p.record,
    signature: p.signature,
    // Earlier versions, oldest first. Each record's `prev` is the SHA-256 of the previous version's signature.
    history: (p.history ?? []).map((h) => ({ record: h.record, signature: h.signature })),
    algorithm: "Ed25519",
    publicKey: v?.publicKey,
    keyId: v ? keyId(v.publicKey) : null,
  });
}
