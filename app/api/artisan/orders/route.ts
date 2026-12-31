import { deps } from "@/lib/commerce/wiring";
import { listArtisanOrders } from "@/lib/commerce/orders";
import { orderRow } from "@/lib/commerce/views";
import { artisanAuth, handle, json } from "@/lib/commerce/http";
import { maybeSweep } from "@/lib/commerce/sweeps";
import { OPEN_STATUSES } from "@/lib/commerce/complaints";
import { CATEGORIES } from "@/lib/commerce/complaintConfig";
import type { Complaint } from "@/lib/commerce/types";
import { openAddress } from "@/lib/commerce/address";

export const GET = (req: Request) =>
  handle(async () => {
    const a = await artisanAuth(req);
    const d = deps();
    await maybeSweep(d);
    const orders = await listArtisanOrders(d, a.id);
    const rows = await Promise.all(orders.map((o) => orderRow(d, o)));
    const complaints = (await d.db.list<Complaint>("complaints", { artisanId: a.id })).filter((c) => CATEGORIES[c.category].toSeller);
    const n = (...s: string[]) => orders.filter((o) => s.includes(o.status)).length;
    return json({
      // Before accepting, the artisan only gets the buyer's first name.
      orders: rows.map((r, i) => {
        const o = orders[i];
        const a = openAddress(o);
        const accepted = Boolean(o.dispatchBy) && !["cancelled", "rejected"].includes(o.status);
        return { ...r, buyerName: a ? (accepted ? a.fullName : a.fullName.split(" ")[0]) : "", needsPaymentConfirm: o.status === "pending_payment", complaints: complaints.filter((c) => c.orderId === r.id).length };
      }),
      summary: {
        total: orders.length,
        new: orders.filter((o) => o.status === "awaiting_acceptance" || o.status === "payment_confirmed" || o.status === "pending_payment").length,
        awaitingAcceptance: n("awaiting_acceptance"),
        preparing: n("accepted", "preparing", "ready_for_pickup", "pickup_scheduled"),
        shipped: n("shipped", "in_transit", "out_for_delivery"),
        delivered: n("delivered", "completed"),
        cancelled: n("cancelled", "rejected", "refunded", "refund_initiated", "refund_processing"),
        pendingComplaints: complaints.filter((c) => OPEN_STATUSES.includes(c.status)).length,
        delayed: orders.filter((o) => o.delayed).length,
      },
      complaints: complaints.map((c) => ({ id: c.id, orderId: c.orderId, category: c.category, status: c.status, summary: c.summary, createdAt: c.createdAt, artisanDueBy: c.artisanDueBy })),
    });
  });
