// Server-side handling of Razorpay's two signals. Both end in confirmPayment(), which is idempotent.
import { applyRefundResult } from "./refunds.ts";
import { confirmPayment } from "./payments.ts";
import type { Deps } from "./orderCore.ts";
import { fetchPaymentLink, orderIdFromReference, parseWebhook, razorpayConfig, verifyCallbackSignature, verifyWebhookSignature, type FetchLike } from "./razorpay.ts";
import { appendAudit } from "./audit.ts";
import { notify, OPS } from "./notify.ts";
import type { Order, Payment } from "./types.ts";
import { paymentIdFor } from "./payments.ts";
import { CommerceError, nowIso, sha256, SYSTEM_ACTOR } from "./util.ts";

/**
 * POST /api/payments/razorpay/webhook. Returns an HTTP status and a short outcome.
 * 401 for a bad or missing signature, 503 when the webhook secret is not configured (never accept unsigned webhooks),
 * 200 for anything handled or intentionally ignored so Razorpay stops retrying.
 */
export async function handleRazorpayWebhook(d: Deps, rawBody: string, headers: { signature: string | null; eventId: string | null }): Promise<{ status: number; outcome: string }> {
  const cfg = razorpayConfig();
  if (!cfg?.webhookSecret) return { status: 503, outcome: "webhook_secret_not_configured" };
  if (!verifyWebhookSignature(rawBody, headers.signature, cfg.webhookSecret)) return { status: 401, outcome: "bad_signature" };
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return { status: 400, outcome: "bad_json" };
  }
  const eventKey = "wh-rzp-" + (headers.eventId ? headers.eventId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 60) : sha256(rawBody).slice(0, 40));
  if (await d.db.get("dedupe", eventKey)) return { status: 200, outcome: "duplicate_event" };

  const ev = parseWebhook(body);
  let outcome = "ignored";
  if (ev.kind === "paid") {
    const order = await d.db.get<Order>("orders", ev.orderId).catch(() => null);
    if (!order) outcome = "unknown_order";
    else outcome = (await confirmPayment(d, { orderId: order.id, gatewayRef: ev.linkId, gatewayPaymentId: ev.gatewayPaymentId, amountPaise: ev.amountPaise, methodDetail: ev.method, verification: "webhook" })).result;
  } else if (ev.kind === "refund") {
    const id = ev.refundId;
    if (!id) outcome = "refund_unmatched";
    else {
      await applyRefundResult(d, id, { status: ev.status, gatewayRefundId: ev.gatewayRefundId, failureReason: ev.status === "failed" ? "Gateway reported the refund as failed." : undefined }).catch((e) => {
        if (!(e instanceof CommerceError && e.code === "not_found")) throw e;
      });
      outcome = "refund_" + ev.status;
    }
  }
  // Recorded only after successful processing, so a crash mid-way lets Razorpay's retry run it again (the handlers are idempotent).
  await d.db.insertIfAbsent("dedupe", { id: eventKey, version: 1, createdAt: nowIso(), note: outcome });
  return { status: 200, outcome };
}

export type CallbackParams = { linkId: string; referenceId: string; status: string; paymentId: string; signature: string };

/**
 * GET /api/payments/razorpay/callback (the buyer's browser coming back from the payment page).
 * Needs a valid signature AND Razorpay's API to say the link is paid for the right amount. Otherwise the order stays unconfirmed
 * and the webhook (or a later retry) will settle it.
 */
export async function handleRazorpayCallback(d: Deps, p: CallbackParams, f: FetchLike = (u, i) => fetch(u, i)): Promise<{ orderId: string; state: "confirmed" | "pending" | "invalid" }> {
  const orderId = orderIdFromReference(p.referenceId);
  const cfg = razorpayConfig();
  if (!cfg) return { orderId, state: "invalid" };
  if (!verifyCallbackSignature({ linkId: p.linkId, referenceId: p.referenceId, status: p.status, paymentId: p.paymentId, signature: p.signature }, cfg.keySecret)) {
    return { orderId, state: "invalid" };
  }
  const order = await d.db.get<Order>("orders", orderId).catch(() => null);
  const pay = order ? await d.db.get<Payment>("payments", paymentIdFor(order.id)) : null;
  if (!order || !pay || (pay.gatewayRef && pay.gatewayRef !== p.linkId)) return { orderId, state: "invalid" };
  if (p.status !== "paid") return { orderId, state: "pending" };
  try {
    const link = await fetchPaymentLink(cfg, f, p.linkId);
    if (link.status !== "paid" || orderIdFromReference(link.referenceId) !== order.id) return { orderId, state: "pending" };
    const r = await confirmPayment(d, { orderId, gatewayRef: p.linkId, gatewayPaymentId: p.paymentId, amountPaise: link.amountPaidPaise, verification: "gateway_api" });
    return { orderId, state: r.result === "amount_mismatch" ? "pending" : "confirmed" };
  } catch (e) {
    await notify(d.db, { to: OPS, event: "payment_verification_failed", orderId, link: `/admin/commerce?order=${orderId}`, title: { en: "Payment could not be verified", hi: "भुगतान की जाँच नहीं हो सकी" }, body: { en: `Order ${orderId}: ${(e as Error).message.slice(0, 120)}`, hi: `ऑर्डर ${orderId}: जाँच विफल` } });
    await appendAudit(d.db, orderId, SYSTEM_ACTOR, "payment.verify_failed", { error: (e as Error).message.slice(0, 160) }).catch(() => {});
    return { orderId, state: "pending" };
  }
}
