import { deps } from "@/lib/commerce/wiring";
import { reopenComplaint } from "@/lib/commerce/complaints";
import { buyerAuth, handle, json, limit, readJson } from "@/lib/commerce/http";
import { isDbId } from "@/lib/commerce/db";
import { CommerceError } from "@/lib/commerce/util";

export const POST = (req: Request, ctx: { params: Promise<{ id: string }> }) =>
  handle(async () => {
    const buyer = await buyerAuth(req);
    await limit(req, "complaint-reopen", 6, 3600_000);
    const { id } = await ctx.params;
    if (!isDbId(id)) throw new CommerceError("not_found", 404);
    const b = await readJson(req);
    const c = await reopenComplaint(deps(), buyer.id, id, String(b.reason ?? ""));
    return json({ status: c.status });
  });
