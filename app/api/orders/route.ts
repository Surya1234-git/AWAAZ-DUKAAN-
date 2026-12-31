import { deps, } from "@/lib/commerce/wiring";
import { createOrder, listBuyerOrders } from "@/lib/commerce/orders";
import { orderRow } from "@/lib/commerce/views";
import { buyerAuth, baseUrl, handle, json, limit, readJson } from "@/lib/commerce/http";
import { maybeSweep } from "@/lib/commerce/sweeps";
import type { PaymentMethod } from "@/lib/commerce/types";
import { OPEN_STATUSES } from "@/lib/commerce/complaints";
import type { Complaint } from "@/lib/commerce/types";

export const GET = (req: Request) =>
  handle(async () => {
    const buyer = await buyerAuth(req);
    const d = deps();
    await maybeSweep(d);
    const orders = await listBuyerOrders(d, buyer.id);
    const rows = await Promise.all(orders.map((o) => orderRow(d, o)));
    const complaints = await d.db.list<Complaint>("complaints", { buyerId: buyer.id });
    const done = ["delivered", "completed"];
    const summary = {
      total: orders.length,
      active: orders.filter((o) => !["completed", "cancelled", "refunded", "rejected"].includes(o.status) && o.status !== "delivered").length,
      delivered: orders.filter((o) => done.includes(o.status)).length,
      cancelled: orders.filter((o) => ["cancelled", "rejected", "refunded"].includes(o.status)).length,
      refunds: orders.filter((o) => ["refund_initiated", "refund_processing", "refunded"].includes(o.status) || o.paymentStatus.includes("refund")).length,
      openComplaints: complaints.filter((c) => OPEN_STATUSES.includes(c.status)).length,
    };
    return json({ orders: rows, summary });
  });

export const POST = (req: Request) =>
  handle(async () => {
    const buyer = await buyerAuth(req);
    await limit(req, "order-create", 20, 3600_000);
    const b = await readJson(req);
    const r = await createOrder(deps(), buyer, {
      productId: String(b.productId ?? ""), quantity: Number(b.quantity), address: b.address,
      paymentMethod: String(b.paymentMethod) as PaymentMethod, idempotencyKey: String(b.idempotencyKey ?? ""),
    }, await baseUrl());
    return json({ orderId: r.order.id, status: r.order.status, action: r.action, replay: r.replay }, r.replay ? 200 : 201);
  });
