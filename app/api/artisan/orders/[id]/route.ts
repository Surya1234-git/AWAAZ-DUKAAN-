import { deps } from "@/lib/commerce/wiring";
import { getArtisanOrder } from "@/lib/commerce/orders";
import { artisanDetail } from "@/lib/commerce/views";
import { artisanAuth, handle, json } from "@/lib/commerce/http";
import { isDbId } from "@/lib/commerce/db";
import { CommerceError } from "@/lib/commerce/util";
import { availableCouriers } from "@/lib/commerce/couriers";
import type { SellerSettings } from "@/lib/commerce/types";

export const GET = (req: Request, ctx: { params: Promise<{ id: string }> }) =>
  handle(async () => {
    const a = await artisanAuth(req);
    const { id } = await ctx.params;
    if (!isDbId(id)) throw new CommerceError("not_found", 404);
    const d = deps();
    const o = await getArtisanOrder(d, a.id, id);
    const s = await d.db.get<SellerSettings>("seller_settings", a.id);
    return json({ ...(await artisanDetail(d, o)), couriers: availableCouriers(), hasPickupAddress: Boolean(s?.pickup), defaultDispatchDays: s?.defaultDispatchDays ?? d.policy.defaultDispatchDays, maxDispatchDays: d.policy.maxDispatchDays });
  });
