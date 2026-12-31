import { deps } from "@/lib/commerce/wiring";
import { buyerCancel, confirmReceipt, retryPayment } from "@/lib/commerce/orders";
import { submitUpiReference } from "@/lib/commerce/payments";
import { buyerAuth, baseUrl, handle, json, limit, readJson } from "@/lib/commerce/http";
import { CommerceError } from "@/lib/commerce/util";
import { isDbId } from "@/lib/commerce/db";

export const POST = (req: Request, ctx: { params: Promise<{ id: string }> }) =>
  handle(async () => {
    const buyer = await buyerAuth(req);
    await limit(req, "order-action", 60, 60_000);
    const { id } = await ctx.params;
    if (!isDbId(id)) throw new CommerceError("not_found", 404);
    const b = await readJson(req);
    const d = deps();
    switch (b.action) {
      case "cancel":
        return json({ status: (await buyerCancel(d, buyer.id, id, String(b.reason ?? ""))).status });
      case "confirm_receipt":
        return json({ status: (await confirmReceipt(d, buyer.id, id)).status });
      case "retry_payment":
        return json({ action: await retryPayment(d, buyer, id, await baseUrl()) });
      case "upi_reference":
        await submitUpiReference(d, buyer.id, id, String(b.utr ?? ""));
        return json({ ok: true });
      default:
        throw new CommerceError("unknown_action", 400);
    }
  });
