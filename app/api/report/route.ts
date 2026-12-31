import { getStore, isSafeId } from "@/lib/store";
import { json, newId, rateLimited } from "@/lib/server";
import { clientIp } from "@/lib/ip";
import type { Report } from "@/lib/types";

const REASONS = new Set<Report["reason"]>(["machine_made", "wrong_price", "fake_artisan", "photo_not_theirs", "other"]);
const AUTO_REVIEW_AT = 3; // this many open reports on one product sends it to the cooperative review queue

// Public: any buyer can report a listing. No login, so it is rate limited per IP.
export async function POST(req: Request) {
  const ip = clientIp(req);
  if (await rateLimited("report:" + ip, 10, 60 * 60_000)) return json({ error: "rate_limited" }, 429);
  const body = (await req.json().catch(() => ({}))) as { productId?: unknown; reason?: unknown; note?: unknown };
  const productId = typeof body.productId === "string" ? body.productId : "";
  const reason = body.reason as Report["reason"];
  if (!isSafeId(productId) || !REASONS.has(reason)) return json({ error: "bad_request" }, 400);
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 300) : "";

  const store = getStore();
  const product = await store.getProduct(productId);
  if (!product || product.status !== "published") return json({ error: "not_found" }, 404);
  // One open report per IP per product, so one person cannot trigger the auto-review alone.
  if (await rateLimited(`report:${ip}:${productId}`, 1, 24 * 60 * 60_000)) return json({ ok: true, duplicate: true });

  await store.addReport({ id: newId(), productId, reason, note, status: "open", createdAt: new Date().toISOString() });
  const open = (await store.listReports("open")).filter((r) => r.productId === productId).length;
  if (open >= AUTO_REVIEW_AT && product.reviewStatus !== "needs_review") {
    await store.saveProduct({ ...product, reviewStatus: "needs_review" });
  }
  return json({ ok: true });
}
