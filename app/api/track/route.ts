import { getStore, isSafeId } from "@/lib/store";
import { json, rateLimited } from "@/lib/server";
import { clientIp } from "@/lib/ip";

// Counts a shop view or a tap on the WhatsApp order button. Called from the browser, so link-preview crawlers are not counted.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { id?: unknown; kind?: unknown };
  const id = typeof body.id === "string" ? body.id : "";
  const kind = body.kind === "tap" ? "tap" : body.kind === "view" ? "view" : null;
  if (!isSafeId(id) || !kind) return json({ error: "bad_request" }, 400);
  if (await rateLimited(`track:${clientIp(req)}:${id}`, 30, 60 * 60_000)) return json({ ok: true });
  const store = getStore();
  const p = await store.getProduct(id);
  if (!p || p.status !== "published") return json({ error: "not_found" }, 404);
  await store.bumpStat(id, kind).catch(() => {});
  return json({ ok: true });
}
