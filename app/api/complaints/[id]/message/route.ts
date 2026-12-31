import { deps } from "@/lib/commerce/wiring";
import { addMessage } from "@/lib/commerce/complaints";
import { anyViewer, handle, json, limit, readJson } from "@/lib/commerce/http";
import { isDbId } from "@/lib/commerce/db";
import { CommerceError } from "@/lib/commerce/util";

export const POST = (req: Request, ctx: { params: Promise<{ id: string }> }) =>
  handle(async () => {
    const v = await anyViewer(req);
    await limit(req, "complaint-msg", 40, 3600_000);
    const { id } = await ctx.params;
    if (!isDbId(id)) throw new CommerceError("not_found", 404);
    const b = await readJson(req);
    const m = await addMessage(deps(), v, id, String(b.body ?? ""), b.internal === true ? "internal" : "all");
    return json({ id: m.id }, 201);
  });
