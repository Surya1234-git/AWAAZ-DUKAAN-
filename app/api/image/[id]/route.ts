import { createHash } from "node:crypto";
import { getStore, isSafeId } from "@/lib/store";

// Public photo endpoint.
//   /api/image/<id>          original bytes (this is what the signature's photo hash covers)
//   /api/image/<id>?w=640    resized JPEG for fast loading on slow connections (display only)
// ETag + must-revalidate: the browser re-checks cheaply (304, no bytes) so an edited or restored photo is never stale.
const WIDTHS = new Set([240, 480, 640, 960, 1280]);

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!isSafeId(id)) return new Response("not found", { status: 404 });
  const store = getStore();
  const product = await store.getProduct(id);
  // Drafts are private to the artisan; only published photos are public.
  if (!product || product.status !== "published") return new Response("not found", { status: 404 });
  const img = await store.getImage(id);
  if (!img) return new Response("not found", { status: 404 });

  const w = Number(new URL(req.url).searchParams.get("w") || 0);
  const wantWidth = WIDTHS.has(w) ? w : 0;
  const etag = '"' + createHash("sha256").update(img.bytes).digest("hex").slice(0, 24) + (wantWidth ? `-w${wantWidth}` : "") + '"';
  const base = {
    etag,
    "cache-control": "public, max-age=0, must-revalidate",
    "x-content-type-options": "nosniff",
  };
  if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: base });

  let bytes: Uint8Array = new Uint8Array(img.bytes);
  let mime = img.mime;
  if (wantWidth) {
    try {
      const sharp = (await import("sharp")).default;
      bytes = new Uint8Array(
        await sharp(img.bytes).rotate().resize({ width: wantWidth, withoutEnlargement: true }).jpeg({ quality: 78, mozjpeg: true }).toBuffer(),
      );
      mime = "image/jpeg";
    } catch (e) {
      // Not an image sharp can read, or sharp unavailable: serve the original rather than fail.
      console.warn("[image] resize failed, serving original:", (e as Error).message);
    }
  }
  return new Response(bytes as BodyInit, { headers: { ...base, "content-type": mime } });
}
