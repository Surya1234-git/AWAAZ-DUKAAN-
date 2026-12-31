import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { makeDeps, newBuyer, ADDRESS, fakeGateway } from "./helpers/commerce.ts";
import { createOrder, acceptOrder, rejectOrder, startPreparing, getBuyerOrder, getArtisanOrder, buyerCancel, listArtisanOrders, artisanView } from "../lib/commerce/orders.ts";
import { confirmPayment, submitUpiReference, sellerConfirmUpi } from "../lib/commerce/payments.ts";
import { handleRazorpayWebhook } from "../lib/commerce/gatewayHandlers.ts";
import { transition } from "../lib/commerce/orderCore.ts";
import { canTransition } from "../lib/commerce/states.ts";
import type { Order, Payment, Refund, OrderHistory } from "../lib/commerce/types.ts";

process.env.RAZORPAY_KEY_ID = "rzp_test_x";
process.env.RAZORPAY_KEY_SECRET = "secret_x";
process.env.RAZORPAY_WEBHOOK_SECRET = "whsec_test";

const tomorrow = () => new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10);
const base = "http://localhost:3000";

async function placed(method: "razorpay" | "upi_direct" | "cod" = "razorpay", env = {}) {
  const calls = fakeGateway();
  const d = await makeDeps(env);
  const buyer = await newBuyer(d);
  const r = await createOrder(d, buyer, { productId: "prod1", quantity: 2, address: ADDRESS, paymentMethod: method, idempotencyKey: "key-" + Math.random() }, base);
  return { d, buyer, calls, ...r };
}

const sign = (body: string) => createHmac("sha256", "whsec_test").update(body).digest("hex");
const paidEvent = (orderId: string, amount: number, payId = "pay_1") =>
  JSON.stringify({ event: "payment_link.paid", payload: { payment_link: { entity: { id: "plink_test1", reference_id: orderId + ".1", amount, amount_paid: amount, status: "paid" } }, payment: { entity: { id: payId, amount, method: "upi", status: "captured" } } } });

test("order uses server-side prices, integer paise, and snapshots the agreed price", async () => {
  const { d, order } = await placed();
  assert.equal(order.items[0].unitPricePaise, 180000);
  assert.equal(order.amounts.subtotal, 360000);
  assert.equal(order.amounts.total, 360000 + 6000);
  assert.ok(Number.isInteger(order.amounts.total));
  d.dir.price = 9999; // artisan later raises the price
  assert.equal((await d.db.get<Order>("orders", order.id))!.amounts.total, 366000);
  assert.equal(order.status, "pending_payment");
});

test("repeated submits with the same idempotency key return the same order (no duplicates)", async () => {
  fakeGateway();
  const d = await makeDeps();
  const buyer = await newBuyer(d);
  const input = { productId: "prod1", quantity: 1, address: ADDRESS, paymentMethod: "razorpay" as const, idempotencyKey: "same-key-123" };
  const results = await Promise.all([createOrder(d, buyer, input, base), createOrder(d, buyer, input, base), createOrder(d, buyer, input, base)]);
  assert.equal(new Set(results.map((r) => r.order.id)).size, 1);
  assert.equal((await d.db.list("orders", { buyerId: buyer.id })).length, 1);
  assert.equal((await d.db.list("payments", {})).length, 1);
});

test("full happy path: paid via verified webhook, accepted, history is complete", async () => {
  const { d, order } = await placed();
  const body = paidEvent(order.id, order.amounts.total);
  const r = await handleRazorpayWebhook(d, body, { signature: sign(body), eventId: "evt_1" });
  assert.equal(r.status, 200);
  const o = (await d.db.get<Order>("orders", order.id))!;
  assert.equal(o.status, "awaiting_acceptance");
  assert.equal(o.paymentStatus, "paid");
  await acceptOrder(d, "ART-AAAAAA", order.id, tomorrow());
  await startPreparing(d, "ART-AAAAAA", order.id);
  const hist = await d.db.list<OrderHistory>("order_history", { orderId: order.id }, { oldestFirst: true });
  assert.deepEqual(hist.map((h) => h.to), ["pending_payment", "payment_confirmed", "awaiting_acceptance", "accepted", "preparing"]);
  assert.equal(hist[3].actorRole, "artisan");
  assert.equal(hist[3].from, "awaiting_acceptance");
});

test("SCENARIO 7: the same payment webhook delivered twice is processed once", async () => {
  const { d, order } = await placed();
  const body = paidEvent(order.id, order.amounts.total);
  const sig = sign(body);
  const a = await handleRazorpayWebhook(d, body, { signature: sig, eventId: "evt_dup" });
  const b = await handleRazorpayWebhook(d, body, { signature: sig, eventId: "evt_dup" });
  const c = await handleRazorpayWebhook(d, body, { signature: sig, eventId: "evt_other_id_same_payment" }); // different event id, same payment
  assert.equal(a.outcome, "confirmed");
  assert.equal(b.outcome, "duplicate_event");
  assert.equal(c.outcome, "already_processed");
  assert.equal((await d.db.list("orders", { buyerId: order.buyerId })).length, 1);
  assert.equal((await d.db.list("settlements", {})).length, 1);
  assert.equal((await d.db.list<Refund>("refunds", {})).length, 0);
  const hist = await d.db.list<OrderHistory>("order_history", { orderId: order.id });
  assert.equal(hist.filter((h) => h.to === "payment_confirmed").length, 1);
});

test("webhooks with a bad or missing signature are rejected and change nothing", async () => {
  const { d, order } = await placed();
  const body = paidEvent(order.id, order.amounts.total);
  assert.equal((await handleRazorpayWebhook(d, body, { signature: "deadbeef", eventId: "e" })).status, 401);
  assert.equal((await handleRazorpayWebhook(d, body, { signature: null, eventId: "e" })).status, 401);
  assert.equal((await d.db.get<Order>("orders", order.id))!.status, "pending_payment");
});

test("a payment with the wrong amount is held for review, never confirmed", async () => {
  const { d, order } = await placed();
  const r = await confirmPayment(d, { orderId: order.id, gatewayPaymentId: "pay_x", amountPaise: 100, verification: "webhook" });
  assert.equal(r.result, "amount_mismatch");
  const o = (await d.db.get<Order>("orders", order.id))!;
  assert.equal(o.status, "pending_payment");
  assert.equal(o.paymentStatus, "verification_pending");
});

test("a second, different payment for the same order is recorded and refunded", async () => {
  const { d, order } = await placed();
  await confirmPayment(d, { orderId: order.id, gatewayPaymentId: "pay_a", amountPaise: order.amounts.total, verification: "webhook" });
  const r = await confirmPayment(d, { orderId: order.id, gatewayPaymentId: "pay_b", amountPaise: order.amounts.total, verification: "webhook" });
  assert.equal(r.result, "duplicate_refunded");
  assert.equal((await d.db.list<Payment>("payments", { orderId: order.id })).filter((p) => p.status === "successful").length, 2);
});

test("SCENARIO 3: artisan rejects a paid order, buyer is told and a refund starts", async () => {
  const { d, order, calls } = await placed();
  await confirmPayment(d, { orderId: order.id, gatewayPaymentId: "pay_1", amountPaise: order.amounts.total, verification: "webhook" });
  await assert.rejects(() => rejectOrder(d, "ART-AAAAAA", order.id, "no"), (e: { code: string }) => e.code === "reason_required");
  await rejectOrder(d, "ART-AAAAAA", order.id, "Out of cloth this month");
  const o = (await d.db.get<Order>("orders", order.id))!;
  assert.equal(o.status, "refund_processing");
  assert.equal(calls.refunds.length, 1);
  assert.equal(calls.refunds[0].amount, order.amounts.total);
  const notes = await d.db.list<{ event: string }>("notifications", { recipientType: "buyer", recipientId: order.buyerId });
  assert.ok(notes.some((n) => n.event === "order_rejected"));
  assert.ok(notes.some((n) => n.event === "refund_initiated"));
});

test("rejecting an unpaid order cancels it without any refund", async () => {
  const { d, order } = await placed("upi_direct");
  await assert.rejects(() => rejectOrder(d, "ART-AAAAAA", order.id, "Cannot make this"), (e: { code: string }) => e.code === "illegal_transition");
});

test("buyer cancels before acceptance: immediate cancel + refund. After acceptance: request to the artisan", async () => {
  const a = await placed();
  await confirmPayment(a.d, { orderId: a.order.id, gatewayPaymentId: "pay_1", amountPaise: a.order.amounts.total, verification: "webhook" });
  await buyerCancel(a.d, a.buyer.id, a.order.id, "changed my mind");
  assert.equal((await a.d.db.get<Order>("orders", a.order.id))!.status, "refund_processing");

  const b = await placed();
  await confirmPayment(b.d, { orderId: b.order.id, gatewayPaymentId: "pay_2", amountPaise: b.order.amounts.total, verification: "webhook" });
  await acceptOrder(b.d, "ART-AAAAAA", b.order.id, tomorrow());
  const o = await buyerCancel(b.d, b.buyer.id, b.order.id, "need it cancelled");
  assert.equal(o.status, "cancellation_requested");
  assert.equal(o.statusBeforeCancel, "accepted");
});

test("direct UPI: buyer reports UTR, artisan confirms, order proceeds; a reused UTR is refused", async () => {
  const { d, order, buyer } = await placed("upi_direct");
  await assert.rejects(() => submitUpiReference(d, buyer.id, order.id, "123"), (e: { code: string }) => e.code === "invalid_utr");
  await submitUpiReference(d, buyer.id, order.id, "412345678901");
  assert.equal((await d.db.get<Order>("orders", order.id))!.paymentStatus, "verification_pending");
  const again = await createOrder(d, buyer, { productId: "prod1", quantity: 1, address: ADDRESS, paymentMethod: "upi_direct", idempotencyKey: "second-order-key" }, base);
  await assert.rejects(() => submitUpiReference(d, buyer.id, again.order.id, "412345678901"), (e: { code: string }) => e.code === "utr_already_used");
  await sellerConfirmUpi(d, "ART-AAAAAA", order.id, true);
  const o = (await d.db.get<Order>("orders", order.id))!;
  assert.equal(o.status, "awaiting_acceptance");
  const pay = (await d.db.list<Payment>("payments", { orderId: order.id }))[0];
  assert.equal(pay.verification, "seller_confirmed");
});

test("SCENARIO 8: other buyers and other artisans cannot read or act on an order", async () => {
  const { d, order, buyer } = await placed();
  await confirmPayment(d, { orderId: order.id, gatewayPaymentId: "pay_1", amountPaise: order.amounts.total, verification: "webhook" });
  const other = await newBuyer(d, "Mallory");
  await assert.rejects(() => getBuyerOrder(d, other.id, order.id), (e: { status: number }) => e.status === 404);
  assert.equal((await getBuyerOrder(d, buyer.id, order.id)).id, order.id);
  await assert.rejects(() => getArtisanOrder(d, "ART-BBBBBB", order.id), (e: { status: number }) => e.status === 404);
  await assert.rejects(() => acceptOrder(d, "ART-BBBBBB", order.id, tomorrow()), (e: { status: number }) => e.status === 404);
  await assert.rejects(() => buyerCancel(d, other.id, order.id, "x"), (e: { status: number }) => e.status === 404);
  assert.equal((await listArtisanOrders(d, "ART-BBBBBB")).length, 0);
});

test("artisan sees only a coarse address until they accept", async () => {
  const { d, order } = await placed();
  await confirmPayment(d, { orderId: order.id, gatewayPaymentId: "pay_1", amountPaise: order.amounts.total, verification: "webhook" });
  const before = await artisanView(d, (await d.db.get<Order>("orders", order.id))!);
  assert.equal(before.addressFull, false);
  assert.deepEqual(Object.keys(before.address as object).sort(), ["city", "district", "pin", "state"]);
  assert.equal((before.buyer as { phone?: string }).phone, undefined);
  await acceptOrder(d, "ART-AAAAAA", order.id, tomorrow());
  const after = await artisanView(d, (await d.db.get<Order>("orders", order.id))!);
  assert.equal(after.addressFull, true);
  assert.equal((after.address as { house: string }).house, "12");
});

test("state machine blocks arbitrary changes", async () => {
  const { d, order } = await placed();
  // unpaid order cannot be shipped or accepted
  await assert.rejects(() => transition(d, order.id, "shipped", { role: "artisan", id: "ART-AAAAAA" }), (e: { code: string }) => e.code === "illegal_transition");
  await assert.rejects(() => acceptOrder(d, "ART-AAAAAA", order.id, tomorrow()), (e: { code: string }) => e.code === "payment_not_confirmed");
  assert.equal(canTransition("delivered", "awaiting_acceptance", "admin"), false);
  assert.equal(canTransition("completed", "dispute_opened", "admin"), false);
  assert.equal(canTransition("completed", "accepted", "admin"), false);
  assert.equal(canTransition("delivered", "delivered", "courier"), false);
  assert.equal(canTransition("shipped", "delivered", "artisan"), false, "an artisan cannot declare their own delivery");
  assert.equal(canTransition("accepted", "refunded", "admin"), false);
});

test("accept needs a sensible dispatch date", async () => {
  const { d, order } = await placed();
  await confirmPayment(d, { orderId: order.id, gatewayPaymentId: "pay_1", amountPaise: order.amounts.total, verification: "webhook" });
  await assert.rejects(() => acceptOrder(d, "ART-AAAAAA", order.id, "2020-01-01"), (e: { code: string }) => e.code === "date_in_past");
  await assert.rejects(() => acceptOrder(d, "ART-AAAAAA", order.id, "2099-01-01"), (e: { code: string }) => e.code === "date_too_far");
  await assert.rejects(() => acceptOrder(d, "ART-AAAAAA", order.id, "tomorrow"), (e: { code: string }) => e.code === "invalid_date");
});

test("checkout validates the address and method on the server", async () => {
  fakeGateway();
  const d = await makeDeps({}, { upi: false });
  const buyer = await newBuyer(d);
  const mk = (over: object) => createOrder(d, buyer, { productId: "prod1", quantity: 1, address: ADDRESS, paymentMethod: "razorpay", idempotencyKey: "k-" + Math.random(), ...over }, base);
  await assert.rejects(() => mk({ address: { ...ADDRESS, pin: "12" } }), (e: { code: string }) => e.code === "invalid_address");
  await assert.rejects(() => mk({ address: { ...ADDRESS, phone: "12345" } }), (e: { code: string }) => e.code === "invalid_address");
  await assert.rejects(() => mk({ quantity: 0 }), (e: { code: string }) => e.code === "invalid_quantity");
  await assert.rejects(() => mk({ paymentMethod: "upi_direct" }), (e: { code: string }) => e.code === "payment_method_unavailable");
  await assert.rejects(() => mk({ paymentMethod: "cod" }), (e: { code: string }) => e.code === "payment_method_unavailable");
  await assert.rejects(() => mk({ productId: "nope" }), (e: { code: string }) => e.code === "product_unavailable");
});
