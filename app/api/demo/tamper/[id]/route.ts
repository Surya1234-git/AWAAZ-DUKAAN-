import { getStore, isSafeId } from "@/lib/store";
import { isAdmin, json, tamperDemoEnabled } from "@/lib/server";

// Live-demo helper: deliberately corrupts a stored product so the verify page flips to "Tampered".
// Disabled unless ENABLE_TAMPER_DEMO=true (default: on in dev, off in production), and always needs the admin key.
const FLIP_AT = 200;

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!tamperDemoEnabled()) return json({ error: "disabled" }, 403);
  // Even with the demo switched on, only someone holding the admin key (the presenter) can corrupt a record.
  if (!isAdmin(req)) return json({ error: "admin_key_required" }, 401);
  const { id } = await ctx.params;
  if (!isSafeId(id)) return json({ error: "not_found" }, 404);
  const body = (await req.json().catch(() => ({}))) as { mode?: string };
  const store = getStore();
  const p = await store.getProduct(id);
  if (!p || p.status !== "published" || !p.record) return json({ error: "not_found" }, 404);

  const flipPhoto = async () => {
    const img = await store.getImage(id);
    if (!img) return;
    const bytes = Buffer.from(img.bytes);
    const i = Math.min(FLIP_AT, bytes.length - 1);
    bytes[i] = bytes[i] ^ 0xff;
    await store.putImage(id, bytes, img.mime);
  };

  if (body.mode === "price") {
    if (p.demo?.originalPrice !== undefined) return json({ ok: true });
    const demo = { ...p.demo, originalPrice: p.listing.priceInr };
    // Attacker raises the price in the database but cannot re-sign it.
    await store.saveProduct({
      ...p,
      demo,
      listing: { ...p.listing, priceInr: p.listing.priceInr * 10 },
      record: { ...p.record, priceInr: p.record.priceInr * 10 },
    });
  } else if (body.mode === "photo") {
    if (p.demo?.photoFlipped) return json({ ok: true });
    await flipPhoto();
    await store.saveProduct({ ...p, demo: { ...p.demo, photoFlipped: true } });
  } else if (body.mode === "restore") {
    let next = { ...p };
    if (p.demo?.originalPrice !== undefined) {
      next = {
        ...next,
        listing: { ...p.listing, priceInr: p.demo.originalPrice },
        record: { ...p.record, priceInr: p.demo.originalPrice },
      };
    }
    if (p.demo?.photoFlipped) await flipPhoto();
    delete next.demo;
    await store.saveProduct(next);
  } else {
    return json({ error: "bad_mode" }, 400);
  }
  return json({ ok: true });
}
