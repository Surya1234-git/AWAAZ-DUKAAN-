import { deps } from "@/lib/commerce/wiring";
import { respondToResolution } from "@/lib/commerce/complaints";
import { buyerAuth, handle, json, readJson } from "@/lib/commerce/http";
import { isDbId } from "@/lib/commerce/db";
import { CommerceError } from "@/lib/commerce/util";

export const POST = (req: Request, ctx: { params: Promise<{ id: string }> }) =>
  handle(async () => {
    const buyer = await buyerAuth(req);
    const { id } = await ctx.params;
    if (!isDbId(id)) throw new CommerceError("not_found", 404);
    const b = await readJson(req);
    await respondToResolution(deps(), buyer.id, id, b.accept === true, String(b.note ?? ""));
    return json({ ok: true });
  });
