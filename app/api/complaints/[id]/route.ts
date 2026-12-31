import { deps } from "@/lib/commerce/wiring";
import { complaintView } from "@/lib/commerce/complaints";
import { anyViewer, handle, json } from "@/lib/commerce/http";
import { isDbId } from "@/lib/commerce/db";
import { CommerceError } from "@/lib/commerce/util";

export const GET = (req: Request, ctx: { params: Promise<{ id: string }> }) =>
  handle(async () => {
    const v = await anyViewer(req);
    const { id } = await ctx.params;
    if (!isDbId(id)) throw new CommerceError("not_found", 404);
    return json({ role: v.role, ...(await complaintView(deps(), v, id)) });
  });
