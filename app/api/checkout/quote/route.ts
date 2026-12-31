import { deps } from "@/lib/commerce/wiring";
import { quote } from "@/lib/commerce/orders";
import { handle, json, limit } from "@/lib/commerce/http";
import { isSafeId } from "@/lib/store";
import { INDIAN_STATES } from "@/lib/commerce/address";
import { formatInr } from "@/lib/commerce/money";

// Public: the server computes every number. The browser only displays them.
export const GET = (req: Request) =>
  handle(async () => {
    await limit(req, "quote", 120, 60_000);
    const u = new URL(req.url);
    const id = u.searchParams.get("productId") ?? "";
    if (!isSafeId(id)) return json({ error: "product_unavailable" }, 404);
    const q = await quote(deps(), id, Number(u.searchParams.get("qty") ?? 1));
    return json({ ...q, states: INDIAN_STATES, display: { total: formatInr(q.amounts.total) } });
  });
