import { deps } from "@/lib/commerce/wiring";
import { acceptOrder, artisanCancel, markReadyForPickup, rejectOrder, respondCancellation, startPreparing, getArtisanOrder } from "@/lib/commerce/orders";
import { sellerConfirmUpi } from "@/lib/commerce/payments";
import { bookApiShipment, bookManualShipment, manualUpdate, markShippedManual, quoteShipping } from "@/lib/commerce/shipping";
import { recordManualRefund } from "@/lib/commerce/refunds";
import { artisanAuth, handle, json, limit, readJson } from "@/lib/commerce/http";
import { CommerceError } from "@/lib/commerce/util";
import { isDbId } from "@/lib/commerce/db";

export const POST = (req: Request, ctx: { params: Promise<{ id: string }> }) =>
  handle(async () => {
    const a = await artisanAuth(req);
    await limit(req, "artisan-order-action", 90, 60_000);
    const { id } = await ctx.params;
    if (!isDbId(id)) throw new CommerceError("not_found", 404);
    const b = await readJson(req);
    const d = deps();
    await getArtisanOrder(d, a.id, id);
    const who = { role: "artisan" as const, id: a.id, name: a.name };
    switch (b.action) {
      case "accept": return json({ status: (await acceptOrder(d, a.id, id, String(b.dispatchDate ?? ""))).status });
      case "reject": return json({ status: (await rejectOrder(d, a.id, id, String(b.reason ?? ""))).status });
      case "prepare": return json({ status: (await startPreparing(d, a.id, id)).status });
      case "ready": return json({ status: (await markReadyForPickup(d, a.id, id)).status });
      case "cancel": return json({ status: (await artisanCancel(d, a.id, id, String(b.reason ?? ""))).status });
      case "confirm_payment": return json({ status: (await sellerConfirmUpi(d, a.id, id, b.received === true)).status });
      case "cancel_response": return json({ status: (await respondCancellation(d, who, id, b.approve === true, String(b.note ?? ""))).status });
      case "quote": return json({ quotes: await quoteShipping(d, a.id, id, String(b.provider ?? "shiprocket")) });
      case "book_api": {
        const s = await bookApiShipment(d, who, id, String(b.provider ?? "shiprocket"), String(b.courierId ?? ""));
        return json({ awb: s.awb, courier: s.courierName });
      }
      case "book_manual": {
        const s = await bookManualShipment(d, who, id, { courierName: String(b.courierName ?? ""), awb: String(b.awb ?? ""), trackingUrl: b.trackingUrl ? String(b.trackingUrl) : undefined, expectedDelivery: b.expectedDelivery ? String(b.expectedDelivery) : undefined, handedOver: b.handedOver === true });
        return json({ awb: s.awb });
      }
      case "mark_shipped": return json({ status: (await markShippedManual(d, a.id, id)).status });
      case "track_update":
        await manualUpdate(d, a.id, id, b.step === "out_for_delivery" ? "out_for_delivery" : "in_transit", b.note ? String(b.note) : undefined);
        return json({ ok: true });
      case "record_refund": return json({ status: (await recordManualRefund(d, String(b.refundId ?? ""), who, String(b.utr ?? ""))).status });
      default: throw new CommerceError("unknown_action", 400);
    }
  });
