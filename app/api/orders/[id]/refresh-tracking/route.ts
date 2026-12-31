import { deps } from "@/lib/commerce/wiring";
import { getBuyerOrder } from "@/lib/commerce/orders";
import { refreshTracking } from "@/lib/commerce/shipping";
import { buyerAuth, handle, json, limit } from "@/lib/commerce/http";
import { isDbId } from "@/lib/commerce/db";
import { CommerceError } from "@/lib/commerce/util";

export const POST = (req: Request, ctx: { params: Promise<{ id: string }> }) =>
  handle(async () => {
    const buyer = await buyerAuth(req);
    await limit(req, "track-refresh", 12, 60_000);
    const { id } = await ctx.params;
    if (!isDbId(id)) throw new CommerceError("not_found", 404);
    const d = deps();
    await getBuyerOrder(d, buyer.id, id);
    let fresh = 0;
    try {
      fresh = await refreshTracking(d, id);
    } catch (e) {
      throw new CommerceError("courier_unreachable", 502, "The courier's tracking could not be reached right now.");
    }
    return json({ newEvents: fresh });
  });
