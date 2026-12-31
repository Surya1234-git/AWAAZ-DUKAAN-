import { deps } from "@/lib/commerce/wiring";
import { listNotifications, markRead } from "@/lib/commerce/notify";
import { anyViewer, handle, json, readJson } from "@/lib/commerce/http";
import { CommerceError } from "@/lib/commerce/util";

async function recipient(req: Request) {
  const v = await anyViewer(req);
  if (v.role === "admin") return { type: "admin" as const, id: "ops" };
  return { type: v.role, id: v.id! };
}

export const GET = (req: Request) =>
  handle(async () => {
    const r = await recipient(req);
    const list = await listNotifications(deps().db, r);
    return json({ notifications: list, unread: list.filter((n) => !n.read).length });
  });

export const POST = (req: Request) =>
  handle(async () => {
    const r = await recipient(req);
    const b = await readJson(req);
    if (b.ids !== undefined && !Array.isArray(b.ids)) throw new CommerceError("bad_request", 400);
    const n = await markRead(deps().db, r, Array.isArray(b.ids) ? b.ids.map(String).slice(0, 100) : undefined);
    return json({ marked: n });
  });
