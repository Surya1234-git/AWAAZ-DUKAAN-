import { deps } from "@/lib/commerce/wiring";
import { getBuyerOrder } from "@/lib/commerce/orders";
import { buyerDetail } from "@/lib/commerce/views";
import { buyerAuth, handle, json } from "@/lib/commerce/http";
import { isDbId } from "@/lib/commerce/db";
import { CommerceError } from "@/lib/commerce/util";

export const GET = (req: Request, ctx: { params: Promise<{ id: string }> }) =>
  handle(async () => {
    const buyer = await buyerAuth(req);
    const { id } = await ctx.params;
    if (!isDbId(id)) throw new CommerceError("not_found", 404);
    const d = deps();
    return json(await buyerDetail(d, await getBuyerOrder(d, buyer.id, id)));
  });
