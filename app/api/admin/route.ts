import { getStore, isSafeId } from "@/lib/store";
import { hashToken, isAdmin, json, newToken } from "@/lib/server";
import { toPublicArtisan } from "@/lib/types";

export async function GET(req: Request) {
  if (!isAdmin(req)) return json({ error: "forbidden" }, 403);
  const store = getStore();
  const [artisans, flagged, openReports] = await Promise.all([store.listArtisans(), store.listNeedsReview(), store.listReports("open")]);
  const reports = await Promise.all(
    openReports.slice(0, 100).map(async (r) => {
      const p = await store.getProduct(r.productId);
      return { id: r.id, productId: r.productId, title: p?.listing.title_en ?? "(removed)", reason: r.reason, note: r.note, createdAt: r.createdAt, live: p?.status === "published" };
    }),
  );
  return json({
    reports,
    artisans: artisans.map(toPublicArtisan),
    flagged: flagged.map((p) => ({
      id: p.id,
      artisanId: p.artisanId,
      title: p.listing.title_en,
      score: p.craftCheck.score,
      reason: p.craftCheck.reason,
    })),
  });
}

// Cooperative / district officer actions.
export async function POST(req: Request) {
  if (!isAdmin(req)) return json({ error: "forbidden" }, 403);
  const body = (await req.json().catch(() => ({}))) as { action?: string; id?: string; by?: string };
  const store = getStore();
  if (body.action === "purge_stale") return json({ ok: true, purged: await store.purgeStale(7 * 86_400_000, 30 * 86_400_000) });
  const id = body.id ?? "";
  if (!isSafeId(id)) return json({ error: "bad_id" }, 400);

  if (body.action === "verify_artisan" || body.action === "unverify_artisan") {
    const a = await store.getArtisan(id);
    if (!a) return json({ error: "not_found" }, 404);
    const verified = body.action === "verify_artisan";
    await store.saveArtisan({ ...a, verified, verifiedBy: verified ? (body.by || "admin").slice(0, 80) : undefined });
    return json({ ok: true });
  }
  if (body.action === "mark_reviewed") {
    const p = await store.getProduct(id);
    if (!p) return json({ error: "not_found" }, 404);
    await store.saveProduct({ ...p, reviewStatus: "reviewed" });
    return json({ ok: true });
  }
  // Lost phone: after checking the artisan's identity in person, the officer issues a new recovery code.
  // It replaces the old token, so the lost phone stops working. The code is shown once and never stored in clear text.
  if (body.action === "reset_token") {
    const a = await store.getArtisan(id);
    if (!a) return json({ error: "not_found" }, 404);
    const token = newToken();
    await store.saveArtisan({ ...a, tokenHash: hashToken(token) });
    return json({ ok: true, artisanId: a.id, recoveryCode: token });
  }
  if (body.action === "dismiss_report") {
    const r = await store.getReport(id);
    if (!r) return json({ error: "not_found" }, 404);
    await store.saveReport({ ...r, status: "dismissed" });
    return json({ ok: true });
  }
  // Take a reported listing offline. `id` is the report id; every open report on that product is closed as actioned.
  if (body.action === "takedown") {
    const r = await store.getReport(id);
    if (!r) return json({ error: "not_found" }, 404);
    const p = await store.getProduct(r.productId);
    if (p && p.status === "published") await store.saveProduct({ ...p, status: "unpublished", unpublishedAt: new Date().toISOString() });
    for (const o of (await store.listReports("open")).filter((x) => x.productId === r.productId)) await store.saveReport({ ...o, status: "actioned" });
    return json({ ok: true });
  }
  return json({ error: "bad_action" }, 400);
}
