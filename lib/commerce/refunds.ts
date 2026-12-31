// Refund workflow. Two honest modes:
//   gateway    - the money went through Razorpay, so we ask Razorpay to refund it;
//   manual_upi - the buyer paid the artisan directly. We cannot move that money; the artisan must send it and record the UTR.
import { appendAudit } from "./audit.ts";
import { mutate } from "./db.ts";
import { formatInr } from "./money.ts";
import { notify, OPS } from "./notify.ts";
import { annotate, links, transition, type Deps } from "./orderCore.ts";
import { gateway } from "./providers.ts";
import type { ActorRef, Order, Payment, Refund } from "./types.ts";
import { CommerceError, detId, fail, nowIso, sha256 } from "./util.ts";

export const paidPayments = async (d: Deps, orderId: string) => (await d.db.list<Payment>("payments", { orderId })).filter((p) => p.status === "successful");

export async function refundable(d: Deps, orderId: string): Promise<number> {
  const paid = (await paidPayments(d, orderId)).reduce((n, p) => n + p.amountPaise, 0);
  const taken = (await d.db.list<Refund>("refunds", { orderId })).filter((r) => r.status !== "failed").reduce((n, r) => n + r.amountPaise, 0);
  return Math.max(0, paid - taken);
}

export type RefundRequest = { amountPaise?: number; reason: string; source: Refund["source"]; by: ActorRef; approvedBy?: string };

/**
 * Creates the refund record and moves the order to "refund initiated" in one atomic step, then tries to execute it.
 * The refund id is derived from the order, source and how many refunds exist, so repeating the same request returns the same refund.
 */
export async function initiateRefund(d: Deps, orderId: string, req: RefundRequest): Promise<Refund> {
  const order = await d.db.get<Order>("orders", orderId);
  if (!order) throw new CommerceError("not_found", 404);
  const paid = await paidPayments(d, orderId);
  if (!paid.length) fail("nothing_to_refund", 409, "No successful payment is recorded for this order.");
  const room = await refundable(d, orderId);
  if (room <= 0) fail("nothing_to_refund", 409, "The full amount paid has already been refunded.");
  const amount = req.amountPaise ?? room;
  if (!Number.isInteger(amount) || amount <= 0 || amount > room) fail("refund_amount_invalid", 400, `Refundable amount is ${formatInr(room)}.`);
  const existing = await d.db.list<Refund>("refunds", { orderId });
  const id = detId("RFD", orderId, req.source, String(existing.length));
  const dup = existing.find((r) => r.id === id);
  if (dup) return dup;
  const pay = paid.find((p) => p.method === "razorpay") ?? paid[0];
  const at = nowIso();
  const refund: Refund = {
    id, version: 1, createdAt: at, orderId, paymentId: pay.id, amountPaise: amount, reason: req.reason.slice(0, 300), source: req.source,
    mode: pay.method === "razorpay" ? "gateway" : "manual_upi", status: "requested",
    requestedBy: req.by.name ?? req.by.role, approvedBy: req.approvedBy, updatedAt: at,
  };
  const canStartFlow = ["cancelled", "rejected", "dispute_resolved"].includes(order.status);
  if (canStartFlow) {
    await transition(d, orderId, "refund_initiated", req.by.role === "admin" ? req.by : { role: "system", name: "system" }, {
      note: `${formatInr(amount)} · ${req.reason}`.slice(0, 200),
      patch: () => ({ paymentStatus: "refund_requested" }),
      extra: () => [{ kind: "insert", coll: "refunds", doc: refund }],
    });
  } else if (!(await d.db.insertIfAbsent("refunds", refund))) {
    return (await d.db.get<Refund>("refunds", id))!;
  } else {
    await annotate(d, orderId, req.by, `Refund of ${formatInr(amount)} recorded (${req.source})`, () => ({ paymentStatus: "refund_requested" }));
  }
  await appendAudit(d.db, orderId, req.by, "refund.requested", { refundId: id, amountPaise: amount, source: req.source, mode: refund.mode }).catch(() => {});
  return executeRefund(d, id);
}

export async function executeRefund(d: Deps, refundId: string): Promise<Refund> {
  const r = await d.db.get<Refund>("refunds", refundId);
  if (!r) throw new CommerceError("not_found", 404);
  if (r.status === "successful" || r.status === "processing") return r;
  if (r.mode === "manual_upi") return r; // waits for the artisan to record the transfer
  const gw = gateway();
  const pay = await d.db.get<Payment>("payments", r.paymentId);
  if (!gw || !pay?.gatewayPaymentId) return markFailed(d, r, "Payment gateway is not configured, so the refund could not be sent automatically.");
  try {
    const res = await gw.refund(pay, r.amountPaise, { refund_id: r.id, order_id: r.orderId }, r.id);
    return applyRefundResult(d, r.id, { status: res.status, gatewayRefundId: res.id });
  } catch (e) {
    return markFailed(d, r, (e as Error).message);
  }
}

async function markFailed(d: Deps, r: Refund, why: string): Promise<Refund> {
  const { doc } = await mutate<Refund>(d.db, "refunds", r.id, (cur) => ({ next: { ...cur, status: "failed", failureReason: why.slice(0, 300), updatedAt: nowIso() } }));
  await annotate(d, r.orderId, { role: "system", name: "system" }, "Refund failed: " + why.slice(0, 120), () => ({ paymentStatus: "refund_failed" })).catch(() => {});
  await notify(d.db, { to: OPS, event: "refund_failed", orderId: r.orderId, link: links.admin(r.orderId), title: { en: "Refund failed", hi: "वापसी विफल" }, body: { en: `Order ${r.orderId}: ${why.slice(0, 140)}`, hi: `ऑर्डर ${r.orderId}: ${why.slice(0, 140)}` } });
  return doc;
}

export async function retryRefund(d: Deps, refundId: string, by: ActorRef): Promise<Refund> {
  const r = await d.db.get<Refund>("refunds", refundId);
  if (!r) throw new CommerceError("not_found", 404);
  if (r.status !== "failed") fail("not_retryable", 409);
  const { doc } = await mutate<Refund>(d.db, "refunds", refundId, (cur) => ({ next: { ...cur, status: "requested", failureReason: undefined, updatedAt: nowIso() } }));
  await appendAudit(d.db, r.orderId, by, "refund.retry", { refundId }).catch(() => {});
  return executeRefund(d, doc.id);
}

/** Idempotent: applying the same result twice leaves one refund and one order transition. */
export async function applyRefundResult(d: Deps, refundId: string, res: { status: "processing" | "successful" | "failed"; gatewayRefundId?: string; reference?: string; failureReason?: string }): Promise<Refund> {
  const cur0 = await d.db.get<Refund>("refunds", refundId);
  if (!cur0) throw new CommerceError("not_found", 404);
  if (cur0.status === "successful") return cur0;
  if (res.status === "failed") return markFailed(d, cur0, res.failureReason ?? "Gateway reported the refund as failed.");
  const { doc: refund } = await mutate<Refund>(d.db, "refunds", refundId, (cur) => ({
    next: { ...cur, status: res.status, gatewayRefundId: res.gatewayRefundId ?? cur.gatewayRefundId, reference: res.reference ?? cur.reference, failureReason: undefined, updatedAt: nowIso(), ...(res.status === "successful" ? { completedAt: nowIso() } : {}) },
  }));
  const order = (await d.db.get<Order>("orders", refund.orderId))!;
  const sys: ActorRef = { role: "system", name: "system" };
  if (res.status === "processing") {
    if (order.status === "refund_initiated") await transition(d, order.id, "refund_processing", sys, { patch: () => ({ paymentStatus: "refund_processing" }), silent: true });
    return refund;
  }
  const paid = (await paidPayments(d, order.id)).reduce((n, p) => n + p.amountPaise, 0);
  const done = (await d.db.list<Refund>("refunds", { orderId: order.id })).filter((r) => r.status === "successful").reduce((n, r) => n + r.amountPaise, 0);
  const full = done >= paid;
  if (order.status === "refund_initiated" || order.status === "refund_processing") {
    await transition(d, order.id, full ? "refunded" : "completed", sys, {
      note: `${formatInr(refund.amountPaise)} refunded${refund.reference ? " · ref " + refund.reference : ""}`,
      patch: () => ({ paymentStatus: full ? "refunded" : "partially_refunded", completedAt: full ? undefined : nowIso() }),
    });
  } else {
    await annotate(d, order.id, sys, `Refund of ${formatInr(refund.amountPaise)} completed`, () => ({ paymentStatus: full ? "refunded" : "partially_refunded" }));
  }
  return refund;
}

/** The artisan (or an admin) records that a direct-UPI refund was sent. The buyer is told and can dispute it. */
export async function recordManualRefund(d: Deps, refundId: string, by: ActorRef, utr: string): Promise<Refund> {
  const r = await d.db.get<Refund>("refunds", refundId);
  if (!r) throw new CommerceError("not_found", 404);
  const order = await d.db.get<Order>("orders", r.orderId);
  if (!order || (by.role === "artisan" && order.artisanId !== by.id)) throw new CommerceError("not_found", 404);
  if (r.mode !== "manual_upi") fail("not_manual", 409, "This refund is sent by the payment gateway.");
  if (r.status === "successful") return r;
  const ref = utr.trim();
  if (!/^\d{12}$/.test(ref)) fail("invalid_utr", 400, "A UPI reference (UTR) is 12 digits.");
  if (!(await d.db.insertIfAbsent("dedupe", { id: "utr-" + sha256("refund:" + ref).slice(0, 40), version: 1, createdAt: nowIso() }))) fail("utr_already_used", 409, "This reference is already recorded against another transaction.");
  await appendAudit(d.db, r.orderId, by, "refund.manual_recorded", { refundId, utr: ref }).catch(() => {});
  const out = await applyRefundResult(d, refundId, { status: "successful", reference: ref });
  await notify(d.db, { to: { type: "buyer", id: order.buyerId }, event: "refund_sent", orderId: order.id, link: links.buyer(order.id), title: { en: "Refund sent by the artisan", hi: "कारीगर ने वापसी भेजी" }, body: { en: `${formatInr(r.amountPaise)} sent, UPI reference ${ref}. If you do not receive it, raise a "Refund not received" complaint.`, hi: `${formatInr(r.amountPaise)} भेजे गए, UPI रेफ़रेंस ${ref}। न मिलें तो "वापसी नहीं मिली" शिकायत दर्ज कीजिए।` } });
  return out;
}

/**
 * Cancelled/rejected orders: start the refund if money was paid; otherwise finish the cancellation.
 * Safe to call more than once.
 */
export async function startRefundFlow(d: Deps, orderId: string, reason: string, source: Refund["source"], by: ActorRef): Promise<void> {
  const order = await d.db.get<Order>("orders", orderId);
  if (!order) return;
  if ((await refundable(d, orderId)) > 0 && ["cancelled", "rejected", "dispute_resolved"].includes(order.status)) {
    await initiateRefund(d, orderId, { reason, source, by });
  } else if (order.status === "rejected") {
    await transition(d, orderId, "cancelled", { role: "system", name: "system" }, { note: "Rejected before any payment was recorded", silent: true });
  }
}
