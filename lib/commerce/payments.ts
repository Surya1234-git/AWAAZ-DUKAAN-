// Payment lifecycle. The rule that matters: an order is only confirmed by server-side evidence
// (verified gateway webhook, gateway API lookup, or the artisan's own confirmation for direct UPI) - never by a browser redirect.
import { appendAudit } from "./audit.ts";
import { mutate, type Op } from "./db.ts";
import { formatInr } from "./money.ts";
import { notify, OPS } from "./notify.ts";
import { annotate, artisanOwns, buyerOwns, links, SYSTEM, transition, type Deps } from "./orderCore.ts";
import { gateway } from "./providers.ts";
import { initiateRefund } from "./refunds.ts";
import { newSettlement } from "./settlements.ts";
import type { Order, Payment } from "./types.ts";
import { addHours, CommerceError, detId, fail, nowIso, sha256 } from "./util.ts";

export type PaymentAction =
  | { type: "redirect"; url: string; expiresAt: string }
  | { type: "upi_direct" }
  | { type: "cod" }
  | { type: "unavailable"; reason: string };

export const paymentIdFor = (orderId: string, extra = "primary"): string => detId("PAY", orderId, extra);

export async function primaryPayment(d: Deps, orderId: string): Promise<Payment | null> {
  return d.db.get<Payment>("payments", paymentIdFor(orderId));
}

export async function startCharge(d: Deps, order: Order, buyer: { name: string; phone: string }, baseUrl: string): Promise<PaymentAction> {
  const pay = await primaryPayment(d, order.id);
  if (!pay) throw new CommerceError("not_found", 404);
  if (order.paymentMethod === "cod") {
    await mutate<Payment>(d.db, "payments", pay.id, (cur) => ({ next: { ...cur, status: "cod_due", updatedAt: nowIso() } }));
    await transition(d, order.id, "payment_confirmed", SYSTEM, {
      note: "Cash on delivery chosen",
      patch: () => ({ paymentStatus: "cod_due", acceptBy: addHours(nowIso(), order.policy.acceptWithinHours) }),
    });
    await transition(d, order.id, "awaiting_acceptance", SYSTEM, {});
    return { type: "cod" };
  }
  if (order.paymentMethod === "upi_direct") {
    await mutate<Payment>(d.db, "payments", pay.id, (cur) => ({ next: { ...cur, status: "pending", updatedAt: nowIso() } }));
    return { type: "upi_direct" };
  }
  const gw = gateway();
  if (!gw) return { type: "unavailable", reason: "The payment gateway is not configured on this server." };
  try {
    const attempt = pay.status === "initiated" && !pay.gatewayRef ? pay.attempt : pay.attempt + 1;
    const c = await gw.createCharge(order, { ...pay, attempt }, buyer, baseUrl, order.policy.paymentWindowMinutes);
    await mutate<Payment>(d.db, "payments", pay.id, (cur) => ({ next: { ...cur, attempt, status: "pending", gatewayRef: c.gatewayRef, paymentUrl: c.paymentUrl, failureReason: undefined, updatedAt: nowIso() } }));
    await mutate<Order>(d.db, "orders", order.id, (cur) => ({ next: { ...cur, paymentStatus: "pending", updatedAt: nowIso() } }));
    return { type: "redirect", url: c.paymentUrl, expiresAt: c.expiresAt };
  } catch (e) {
    const why = (e as Error).message.slice(0, 200);
    await mutate<Payment>(d.db, "payments", pay.id, (cur) => ({ next: { ...cur, status: "failed", failureReason: why, updatedAt: nowIso() } }));
    await notify(d.db, { to: OPS, event: "payment_setup_failed", orderId: order.id, link: links.admin(order.id), title: { en: "Could not create a payment", hi: "भुगतान नहीं बन सका" }, body: { en: `Order ${order.id}: ${why}`, hi: `ऑर्डर ${order.id}: ${why}` } });
    return { type: "unavailable", reason: "The payment provider could not start this payment. Please try again in a moment." };
  }
}

export type ConfirmInput = {
  orderId: string;
  gatewayRef?: string;
  gatewayPaymentId: string;
  amountPaise: number;
  methodDetail?: string;
  verification: Payment["verification"];
};
export type ConfirmResult = { result: "confirmed" | "already_processed" | "amount_mismatch" | "late_refunded" | "duplicate_refunded"; order: Order };

/**
 * Idempotent. Called by the verified webhook, the verified callback and the seller confirmation.
 * Running it twice with the same gatewayPaymentId changes nothing the second time.
 */
export async function confirmPayment(d: Deps, i: ConfirmInput): Promise<ConfirmResult> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const order = await d.db.get<Order>("orders", i.orderId);
    if (!order) throw new CommerceError("not_found", 404);
    const pay = await primaryPayment(d, order.id);
    if (!pay) throw new CommerceError("not_found", 404);

    if (pay.status === "successful") {
      if (pay.gatewayPaymentId === i.gatewayPaymentId) return { result: "already_processed", order };
      return recordExtraPayment(d, order, i, "duplicate_refunded");
    }
    if (i.amountPaise !== pay.amountPaise) {
      await mutate<Payment>(d.db, "payments", pay.id, (cur) => ({ next: { ...cur, status: "verification_pending", failureReason: `amount mismatch: paid ${i.amountPaise}, expected ${cur.amountPaise}`, gatewayPaymentId: i.gatewayPaymentId, updatedAt: nowIso() } }));
      await annotate(d, order.id, SYSTEM, "Payment received with a different amount; held for review", (o) => ({ paymentStatus: "verification_pending", ...(o.status ? {} : {}) }));
      await notify(d.db, { to: OPS, event: "payment_verification_failed", orderId: order.id, link: links.admin(order.id), title: { en: "Payment amount mismatch", hi: "भुगतान की राशि मेल नहीं खाती" }, body: { en: `Order ${order.id}: gateway reports ${formatInr(i.amountPaise)}, expected ${formatInr(pay.amountPaise)}.`, hi: `ऑर्डर ${order.id}: गेटवे ${formatInr(i.amountPaise)}, अपेक्षित ${formatInr(pay.amountPaise)}।` } });
      return { result: "amount_mismatch", order };
    }
    if (order.status !== "pending_payment") return recordExtraPayment(d, order, i, "late_refunded");

    const paidAt = nowIso();
    const nextPay: Payment = { ...pay, status: "successful", gatewayRef: i.gatewayRef ?? pay.gatewayRef, gatewayPaymentId: i.gatewayPaymentId, methodDetail: i.methodDetail ?? pay.methodDetail, paidAt, verification: i.verification, failureReason: undefined, updatedAt: paidAt };
    try {
      const confirmed = await transition(d, order.id, "payment_confirmed", SYSTEM, {
        note: `Payment verified (${i.verification})`,
        patch: () => ({ paymentStatus: "paid", acceptBy: addHours(paidAt, order.policy.acceptWithinHours) }),
        extra: (o): Op[] => [
          { kind: "cas", coll: "payments", doc: nextPay, expected: pay.version },
          { kind: "insert", coll: "settlements", doc: newSettlement(d, o, nextPay) },
        ],
      });
      await appendAudit(d.db, order.id, SYSTEM, "payment.confirmed", { paymentId: pay.id, gatewayPaymentId: i.gatewayPaymentId, amountPaise: i.amountPaise, verification: i.verification }).catch(() => {});
      const awaiting = await transition(d, order.id, "awaiting_acceptance", SYSTEM, {});
      return { result: "confirmed", order: awaiting ?? confirmed };
    } catch (e) {
      if (e instanceof CommerceError && (e.code === "conflict" || e.code === "illegal_transition")) continue; // another request got there first: re-read and decide again
      throw e;
    }
  }
  const order = (await d.db.get<Order>("orders", i.orderId))!;
  return { result: "already_processed", order };
}

/** Money arrived but the order cannot use it (cancelled/expired, or a second payment). Record it and refund it in full. */
async function recordExtraPayment(d: Deps, order: Order, i: ConfirmInput, result: "late_refunded" | "duplicate_refunded"): Promise<ConfirmResult> {
  const id = paymentIdFor(order.id, i.gatewayPaymentId);
  const at = nowIso();
  const pay: Payment = {
    id, version: 1, createdAt: at, orderId: order.id, method: order.paymentMethod, provider: "razorpay", status: "successful", amountPaise: i.amountPaise,
    currency: "INR", attempt: 0, gatewayRef: i.gatewayRef, gatewayPaymentId: i.gatewayPaymentId, methodDetail: i.methodDetail, paidAt: at, verification: i.verification, updatedAt: at,
  };
  if (!(await d.db.insertIfAbsent("payments", pay))) return { result: "already_processed", order };
  await notify(d.db, { to: OPS, event: result, orderId: order.id, link: links.admin(order.id), title: { en: result === "late_refunded" ? "Payment arrived after cancellation" : "Duplicate payment received", hi: result === "late_refunded" ? "रद्द ऑर्डर पर भुगतान आया" : "दोहरा भुगतान मिला" }, body: { en: `Order ${order.id}: ${formatInr(i.amountPaise)} is being refunded automatically.`, hi: `ऑर्डर ${order.id}: ${formatInr(i.amountPaise)} अपने-आप वापस हो रहे हैं।` } });
  const refundable = order.status === "cancelled" || order.status === "rejected";
  if (refundable) await initiateRefund(d, order.id, { amountPaise: i.amountPaise, reason: "Payment received after the order was cancelled", source: "late_payment", by: SYSTEM }).catch((e) => console.warn("[late refund]", (e as Error).message));
  else await appendAudit(d.db, order.id, SYSTEM, "payment.duplicate", { paymentId: id, amountPaise: i.amountPaise }).catch(() => {});
  return { result, order: (await d.db.get<Order>("orders", order.id))! };
}

/* ------------------------------ direct UPI: buyer reports, artisan confirms ------------------------------ */
export async function submitUpiReference(d: Deps, buyerId: string, orderId: string, utrRaw: string): Promise<Payment> {
  const order = await d.db.get<Order>("orders", orderId);
  if (!order) throw new CommerceError("not_found", 404);
  buyerOwns(order, buyerId);
  if (order.paymentMethod !== "upi_direct" || order.status !== "pending_payment") fail("not_applicable", 409);
  const utr = utrRaw.replace(/\s/g, "");
  if (!/^\d{12}$/.test(utr)) fail("invalid_utr", 400, "A UPI reference (UTR) is 12 digits. You can find it in your UPI app under the payment details.");
  const key = "utr-" + sha256("pay:" + utr).slice(0, 40);
  if (!(await d.db.insertIfAbsent("dedupe", { id: key, version: 1, createdAt: nowIso(), note: orderId }))) {
    const pay0 = await primaryPayment(d, orderId);
    if (pay0?.utr !== utr) fail("utr_already_used", 409, "This reference has already been used for another order.");
  }
  const { doc } = await mutate<Payment>(d.db, "payments", paymentIdFor(orderId), (cur) => ({ next: { ...cur, status: "verification_pending", utr, failureReason: undefined, updatedAt: nowIso() } }));
  await annotate(d, orderId, { role: "buyer", id: buyerId }, "Buyer reported a UPI payment; waiting for the artisan to confirm", () => ({ paymentStatus: "verification_pending" }));
  await notify(d.db, { to: { type: "artisan", id: order.artisanId }, event: "confirm_upi_payment", orderId, link: links.artisan(orderId), title: { en: "Confirm a payment", hi: "भुगतान की पुष्टि कीजिए" }, body: { en: `A buyer says they paid ${formatInr(order.amounts.total)} by UPI (reference ${utr}). Check your UPI app and confirm.`, hi: `ख़रीदार के अनुसार उसने UPI से ${formatInr(order.amounts.total)} दिए (रेफ़रेंस ${utr})। अपना UPI ऐप देखकर पुष्टि कीजिए।` } });
  return doc;
}

export async function sellerConfirmUpi(d: Deps, artisanId: string, orderId: string, received: boolean): Promise<Order> {
  const order = await d.db.get<Order>("orders", orderId);
  if (!order) throw new CommerceError("not_found", 404);
  artisanOwns(order, artisanId);
  const pay = await primaryPayment(d, orderId);
  if (!pay || pay.method !== "upi_direct" || pay.status !== "verification_pending" || !pay.utr) fail("not_applicable", 409, "There is no UPI payment waiting for your confirmation.");
  const art = { role: "artisan" as const, id: artisanId };
  if (received) {
    const r = await confirmPayment(d, { orderId, gatewayPaymentId: "utr:" + pay.utr!, amountPaise: pay.amountPaise, methodDetail: "upi", verification: "seller_confirmed" });
    await appendAudit(d.db, orderId, art, "payment.seller_confirmed", { utr: pay.utr }).catch(() => {});
    return r.order;
  }
  await mutate<Payment>(d.db, "payments", pay.id, (cur) => ({ next: { ...cur, status: "pending", failureReason: "The artisan could not find this payment.", updatedAt: nowIso() } }));
  const o = await annotate(d, orderId, art, "Artisan could not find the reported payment", () => ({ paymentStatus: "pending" }));
  await appendAudit(d.db, orderId, art, "payment.seller_denied", { utr: pay.utr }).catch(() => {});
  await notify(d.db, { to: { type: "buyer", id: order.buyerId }, event: "payment_not_found", orderId, link: links.buyer(orderId), title: { en: "Payment not found by the artisan", hi: "कारीगर को भुगतान नहीं मिला" }, body: { en: "Check the reference number and try again. If money left your account, raise a \"Payment deducted but order not confirmed\" complaint with your receipt.", hi: "रेफ़रेंस नंबर जाँचकर फिर भेजिए। पैसा कट गया हो तो रसीद के साथ \"भुगतान कटा पर ऑर्डर पक्का नहीं\" शिकायत दर्ज कीजिए।" } });
  await notify(d.db, { to: OPS, event: "payment_disputed", orderId, link: links.admin(orderId), title: { en: "Artisan denies a UPI payment", hi: "कारीगर ने UPI भुगतान से इनकार किया" }, body: { en: `Order ${orderId}: buyer reported UTR ${pay.utr}.`, hi: `ऑर्डर ${orderId}: ख़रीदार का UTR ${pay.utr}।` } });
  return o;
}
