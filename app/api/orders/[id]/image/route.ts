import { deps } from "@/lib/commerce/wiring";
import { anyViewer, file, handle } from "@/lib/commerce/http";
import { isDbId } from "@/lib/commerce/db";
import { CommerceError } from "@/lib/commerce/util";
import type { Order } from "@/lib/commerce/types";

// The photo as it was when the order was placed. Only the buyer, the artisan on the order, or an admin can fetch it.
export const GET = (req: Request, ctx: { params: Promise<{ id: string }> }) =>
  handle(async () => {
    const v = await anyViewer(req);
    const { id } = await ctx.params;
    if (!isDbId(id)) throw new CommerceError("not_found", 404);
    const d = deps();
    const o = await d.db.get<Order>("orders", id);
    if (!o || (v.role === "buyer" && o.buyerId !== v.id) || (v.role === "artisan" && o.artisanId !== v.id)) throw new CommerceError("not_found", 404);
    const blob = await d.db.getBlob("orderimg", id);
    if (!blob) throw new CommerceError("not_found", 404);
    return file(blob.bytes, blob.mime, undefined);
  });
