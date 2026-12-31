import { validateEditedListing } from "@/lib/listing";
import { signCurrent } from "@/lib/sign";
import { getStore, isSafeId } from "@/lib/store";
import { json, requireArtisan } from "@/lib/server";

type Ctx = { params: Promise<{ id: string }> };

async function loadOwned(req: Request, ctx: Ctx) {
  const artisan = await requireArtisan(req);
  if (artisan instanceof Response) return { error: artisan };
  const { id } = await ctx.params;
  if (!isSafeId(id)) return { error: json({ error: "not_found" }, 404) };
  const product = await getStore().getProduct(id);
  // 404 (not 403) for other people's products so ids cannot be probed.
  if (!product || product.artisanId !== artisan.id || product.status !== "published") return { error: json({ error: "not_found" }, 404) };
  return { artisan, product };
}

/** Edit a published listing. The record is re-signed, so the proof always matches what the shop shows. */
export async function PATCH(req: Request, ctx: Ctx) {
  const r = await loadOwned(req, ctx);
  if (r.error) return r.error;
  const { artisan, product } = r;
  if (product.demo) return json({ error: "restore_demo_first" }, 409);

  const body = (await req.json().catch(() => ({}))) as { listing?: unknown };
  const edited = validateEditedListing(body.listing);
  if (!edited) return json({ error: "invalid_listing", hint: "all texts required and price must be above 0" }, 400);

  const store = getStore();
  const image = await store.getImage(product.id);
  if (!image) return json({ error: "image_missing" }, 500);

  if (!product.record || !product.signature) return json({ error: "not_signed" }, 500);
  if ((product.history?.length ?? 0) >= 100) return json({ error: "too_many_edits" }, 409);

  // The previous version moves into history, and the new record links to its signature (tamper-evident chain).
  const { record, signature, keyId } = signCurrent({
    productId: product.id,
    artisan,
    listing: edited,
    imageBytes: image.bytes,
    prevSignature: product.signature,
  });
  const previous = { record: product.record, signature: product.signature, keyId: product.keyId, listing: product.listing };
  await store.saveProduct({
    ...product,
    history: [...(product.history ?? []), previous],
    listing: edited,
    edited: true,
    revision: (product.revision ?? 0) + 1,
    record,
    signature,
    keyId,
  });
  return json({ ok: true, revision: (product.revision ?? 0) + 1, signedAt: record.signedAt });
}

/**
 * Take a product off the public site (shop, photo and proof URLs return 404). It is kept privately for 30 days, then purged.
 * With ?permanent=1 the product, its photo, history and counters are erased immediately.
 */
export async function DELETE(req: Request, ctx: Ctx) {
  const r = await loadOwned(req, ctx);
  if (r.error) return r.error;
  if (new URL(req.url).searchParams.get("permanent") === "1") {
    await getStore().deleteProduct(r.product.id);
    return json({ ok: true, deleted: true });
  }
  await getStore().saveProduct({ ...r.product, status: "unpublished", unpublishedAt: new Date().toISOString() });
  return json({ ok: true });
}
