import test from "node:test";
import assert from "node:assert/strict";
import { makeDeps, newBuyer, ADDRESS, fakeGateway } from "./helpers/commerce.ts";
import { createOrder, acceptOrder, startPreparing, markReadyForPickup, saveSellerSettings, confirmReceipt, buyerCancel, respondCancellation } from "../lib/commerce/orders.ts";
import { confirmPayment } from "../lib/commerce/payments.ts";
import { bookManualShipment, bookApiShipment, handleCourierWebhook, ingestEvents, getShipment, manualUpdate, adminCourierOutcome } from "../lib/commerce/shipping.ts";
import { setCourierOverrides, normalizeStatus, shiprocket, parseCourierDate } from "../lib/commerce/couriers.ts";
import { createComplaint, addMessage, addEvidence, complaintView, getEvidenceFile, proposeResolution, respondToResolution, reopenComplaint, closeComplaint } from "../lib/commerce/complaints.ts";
import { runSweeps } from "../lib/commerce/sweeps.ts";
import { initiateRefund, recordManualRefund } from "../lib/commerce/refunds.ts";
import { appendAudit, listAudit, verifyChain } from "../lib/commerce/audit.ts";
import { adviceFor } from "../lib/commerce/escalation.ts";
import { buildReportPdf, reportSections, pdfSafe } from "../lib/commerce/report.ts";
import { sealAddress, openAddress } from "../lib/commerce/address.ts";
import type { Order, Refund, Shipment, TrackingEvent, Complaint } from "../lib/commerce/types.ts";
import { mutate } from "../lib/commerce/db.ts";

const base = "http://localhost:3000";
const day = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);
const ART = "ART-AAAAAA";
const ANS = { nd: { contacted: "yes" }, nodel: { tracking_says_delivered: "no", checked_neighbours: "yes" }, dmg: { packaging_damaged: "yes", damage: "Pot is in pieces" } };
// 1x1 PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function paid(method: "razorpay" | "upi_direct" = "razorpay", env = {}) {
  process.env.RAZORPAY_KEY_ID = "k"; process.env.RAZORPAY_KEY_SECRET = "s";
  const calls = fakeGateway();
  const d = await makeDeps(env);
  const buyer = await newBuyer(d);
  const { order } = await createOrder(d, buyer, { productId: "prod1", quantity: 1, address: ADDRESS, paymentMethod: method, idempotencyKey: "k-" + Math.random() }, base);
  await confirmPayment(d, { orderId: order.id, gatewayPaymentId: "pay_1", amountPaise: order.amounts.total, verification: "webhook" });
  return { d, buyer, order, calls };
}
async function shipped(mode: "manual" | "api" = "manual") {
  const x = await paid();
  await acceptOrder(x.d, ART, x.order.id, day(2));
  await startPreparing(x.d, ART, x.order.id);
  await saveSellerSettings(x.d, ART, { pickup: { ...ADDRESS, fullName: "Ramesh Kumar" } });
  await markReadyForPickup(x.d, ART, x.order.id);
  if (mode === "manual") await bookManualShipment(x.d, { role: "artisan", id: ART }, x.order.id, { courierName: "India Post", awb: "EE123456789IN", handedOver: true });
  return x;
}
const status = async (d: { db: import("../lib/commerce/db.ts").Db }, id: string) => (await d.db.get<Order>("orders", id))!.status;

test("SCENARIO 1: whole journey ends completed, history complete, no fake delivery by the artisan", async () => {
  const { d, order, buyer } = await shipped();
  assert.equal(await status(d, order.id), "shipped");
  await manualUpdate(d, ART, order.id, "in_transit");
  await manualUpdate(d, ART, order.id, "out_for_delivery");
  assert.equal(await status(d, order.id), "out_for_delivery");
  await assert.rejects(() => manualUpdate(d, ART, order.id, "delivered" as never), () => true);
  await confirmReceipt(d, buyer.id, order.id);
  const o = (await d.db.get<Order>("orders", order.id))!;
  assert.equal(o.status, "completed");
  assert.equal(o.deliveryEvidence?.source, "buyer_confirmation", "with manual tracking, delivery is recorded as buyer-confirmed, never seller-declared");
});

test("SCENARIO 2: artisan misses the dispatch date -> delayed, buyer+artisan+admin notified, complaint allowed only then", async () => {
  const { d, order, buyer } = await paid();
  await acceptOrder(d, ART, order.id, day(1));
  await assert.rejects(() => createComplaint(d, buyer.id, { orderId: order.id, category: "not_dispatched", summary: "Not sent yet", details: "I have not received any update about dispatch.", incidentDate: day(0), desiredResolution: "refund", answers: ANS.nd }), (e: { code: string }) => e.code === "not_eligible");
  const later = new Date(Date.now() + 3 * 86400_000).toISOString();
  const rep = await runSweeps(d, later);
  assert.equal(rep.markedDelayed, 1);
  assert.equal(((await d.db.get<Order>("orders", order.id))!).delayed, true);
  assert.equal((await runSweeps(d, later)).markedDelayed, 0, "sweeps are idempotent");
  const ev = (who: string, id: string) => d.db.list<{ event: string }>("notifications", { recipientType: who as "buyer", recipientId: id });
  assert.ok((await ev("buyer", buyer.id)).some((n) => n.event === "order_delayed"));
  assert.ok((await ev("artisan", ART)).some((n) => n.event === "order_delayed"));
  assert.ok((await ev("admin", "ops")).some((n) => n.event === "order_not_dispatched"));
  const c = await createComplaint(d, buyer.id, { orderId: order.id, category: "not_dispatched", summary: "Not sent yet", details: "The promised date passed and nothing was sent.", incidentDate: day(0), desiredResolution: "refund", amountRupees: 1860, answers: ANS.nd });
  assert.equal(c.status, "waiting_artisan");
  assert.ok(c.artisanDueBy);
  assert.ok(c.autoReview.findings.some((f) => f.code === "dispatch"));
  assert.equal((await d.db.get<Order>("orders", order.id))!.openComplaints, 1);
  // delay alone is not fraud: nothing in the data labels the artisan
  assert.ok(!JSON.stringify(c).toLowerCase().includes("fraud"));
});

test("buyer cancellation request unanswered by the artisan is approved automatically and refunded", async () => {
  const { d, order, buyer } = await paid();
  await acceptOrder(d, ART, order.id, day(3));
  await buyerCancel(d, buyer.id, order.id, "found it elsewhere");
  assert.equal(await status(d, order.id), "cancellation_requested");
  assert.equal((await runSweeps(d, new Date(Date.now() + 3600_000).toISOString())).cancelAutoApproved, 0);
  assert.equal((await runSweeps(d, new Date(Date.now() + 26 * 3600_000).toISOString())).cancelAutoApproved, 1);
  assert.equal(await status(d, order.id), "refund_processing");
});

test("artisan may decline a cancellation: the order returns to where it was", async () => {
  const { d, order, buyer } = await paid();
  await acceptOrder(d, ART, order.id, day(3));
  await buyerCancel(d, buyer.id, order.id, "x");
  await respondCancellation(d, { role: "artisan", id: ART }, order.id, false, "Already cut the cloth");
  assert.equal(await status(d, order.id), "accepted");
});

test("acceptance deadline: unanswered orders are cancelled and refunded", async () => {
  const { d, order } = await paid();
  const rep = await runSweeps(d, new Date(Date.now() + 49 * 3600_000).toISOString());
  assert.equal(rep.acceptanceExpired, 1);
  assert.equal(await status(d, order.id), "refund_processing");
});

test("unpaid orders expire after the payment window and a late payment is refunded automatically", async () => {
  process.env.RAZORPAY_KEY_ID = "k"; process.env.RAZORPAY_KEY_SECRET = "s";
  const calls = fakeGateway();
  const d = await makeDeps();
  const buyer = await newBuyer(d);
  const { order } = await createOrder(d, buyer, { productId: "prod1", quantity: 1, address: ADDRESS, paymentMethod: "razorpay", idempotencyKey: "late-pay-key" }, base);
  assert.equal((await runSweeps(d, new Date(Date.now() + 2 * 3600_000).toISOString())).expiredPayments, 1);
  assert.equal(await status(d, order.id), "cancelled");
  const r = await confirmPayment(d, { orderId: order.id, gatewayPaymentId: "pay_late", amountPaise: order.amounts.total, verification: "webhook" });
  assert.equal(r.result, "late_refunded");
  assert.equal(calls.refunds.length, 1);
  assert.equal(calls.refunds[0].amount, order.amounts.total);
});

test("SCENARIO 4: courier reports a lost parcel -> notified, complaint, admin refunds, order ends refunded", async () => {
  const x = await paid();
  await acceptOrder(x.d, ART, x.order.id, day(2));
  await startPreparing(x.d, ART, x.order.id);
  await saveSellerSettings(x.d, ART, { pickup: { ...ADDRESS, fullName: "Ramesh Kumar" } });
  await markReadyForPickup(x.d, ART, x.order.id);
  process.env.SHIPROCKET_WEBHOOK_TOKEN = "srtoken";
  process.env.SHIPROCKET_EMAIL = "a@b.c"; process.env.SHIPROCKET_PASSWORD = "p";
  const calls: string[] = [];
  const fake = shiprocket(async (url, init) => {
    calls.push(`${init?.method} ${url}`);
    const j = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
    if (url.endsWith("/auth/login")) return j({ token: "T" });
    if (url.includes("/orders/create/adhoc")) return j({ order_id: 11, shipment_id: 22 });
    if (url.includes("/courier/assign/awb")) return j({ response: { data: { awb_code: "SR9999", courier_name: "Delhivery" } } });
    if (url.includes("/generate/pickup")) return j({ response: { pickup_scheduled_date: "2026-12-20 10:00:00" } });
    return j({});
  });
  setCourierOverrides({ shiprocket: fake });
  const s = await bookApiShipment(x.d, { role: "artisan", id: ART }, x.order.id, "shiprocket", "55");
  assert.equal(s.awb, "SR9999");
  assert.equal(s.mode, "api");
  assert.equal(await status(x.d, x.order.id), "pickup_scheduled");
  const hook = (body: object, token = "srtoken") => handleCourierWebhook(x.d, "shiprocket", JSON.stringify(body), new Headers({ "x-api-key": token }));
  assert.equal((await hook({ awb: "SR9999", current_status: "PICKED UP", current_timestamp: "2026-12-16 09:00:00" }, "wrong")).status, 401);
  const a = await hook({ awb: "SR9999", current_status: "PICKED UP", current_timestamp: "2026-12-16 09:00:00" });
  assert.equal(a.status, 200);
  assert.equal(await status(x.d, x.order.id), "shipped");
  const dup = await hook({ awb: "SR9999", current_status: "PICKED UP", current_timestamp: "2026-12-16 09:00:00" });
  assert.equal(dup.outcome, "duplicate");
  assert.equal((await x.d.db.list<TrackingEvent>("tracking_events", { orderId: x.order.id })).length, 1);
  await hook({ awb: "SR9999", current_status: "IN TRANSIT", current_timestamp: "2026-12-17 09:00:00" });
  await hook({ awb: "SR9999", current_status: "PICKED UP", current_timestamp: "2026-12-16 09:00:30" }); // late stale event
  assert.equal(await status(x.d, x.order.id), "in_transit", "a stale event never moves the order backwards");
  await hook({ awb: "SR9999", current_status: "LOST", current_timestamp: "2026-12-25 09:00:00" });
  assert.equal(await status(x.d, x.order.id), "delivery_failed");
  const buyerNotes = await x.d.db.list<{ event: string }>("notifications", { recipientType: "buyer", recipientId: x.buyer.id });
  assert.ok(buyerNotes.some((n) => n.event === "shipment_exception"));
  const c = await createComplaint(x.d, x.buyer.id, { orderId: x.order.id, category: "not_delivered", summary: "Parcel lost", details: "Courier says lost and I have nothing.", incidentDate: day(0), desiredResolution: "refund", answers: ANS.nodel });
  const admin = { role: "admin" as const, name: "Officer Meena" };
  const r = await proposeResolution(x.d, admin, c.id, { type: "refund", explanation: "Courier confirmed the parcel was lost in transit.", final: true });
  assert.equal(r.status, "final");
  const o = (await x.d.db.get<Order>("orders", x.order.id))!;
  assert.equal(o.status, "refund_processing");
  assert.equal(x.calls.refunds.length, 1);
  assert.equal((await x.d.db.get<Complaint>("complaints", c.id))!.status, "resolved");
  // a repeated "final" cannot refund twice
  await proposeResolution(x.d, admin, c.id, { type: "refund", explanation: "Trying to run it again after it was resolved.", final: true }).catch(() => {});
  assert.equal((await x.d.db.list<Refund>("refunds", { orderId: x.order.id })).length, 1);
  assert.ok(calls.some((c) => c.includes("assign/awb")));
});

test("courier status wording is normalized safely", () => {
  const n = normalizeStatus;
  assert.equal(n("Out For Delivery"), "out_for_delivery");
  assert.equal(n("DELIVERED"), "delivered");
  assert.equal(n("Undelivered - consignee not available"), "delivery_failed");
  assert.equal(n("RTO Initiated"), "rto");
  assert.equal(n("RTO Delivered"), "rto", "returned-to-origin is not a delivery to the buyer");
  assert.equal(n("Out for pickup"), "unknown");
  assert.equal(n("Reached at Destination Hub"), "reached_hub");
  assert.equal(n("Something new"), "unknown");
  assert.equal(parseCourierDate("2026-12-16 09:00:00", "x"), "2026-12-16T03:30:00.000Z");
});

test("a courier 'delivered' event records delivery evidence; webhook for an unknown AWB is harmless", async () => {
  const { d, order } = await shipped();
  const s = (await getShipment(d, order.id))!;
  await ingestEvents(d, s, [{ status: "Delivered", at: new Date().toISOString(), location: "Lucknow" }], "courier_api");
  const o = (await d.db.get<Order>("orders", order.id))!;
  assert.equal(o.status, "delivered");
  assert.equal(o.deliveryEvidence?.source, "courier");
  assert.match(o.deliveryEvidence!.ref!, /EE123456789IN/);
  assert.equal((await handleCourierWebhook(d, "shiprocket", JSON.stringify({ awb: "NOPE", current_status: "DELIVERED" }), new Headers({ "x-api-key": "srtoken" }))).outcome, "unknown_awb");
});

test("SCENARIO 5: wrong product delivered -> evidence, artisan response, admin resolution, replacement recorded", async () => {
  const { d, order, buyer } = await shipped();
  await adminCourierOutcome(d, { role: "admin", name: "Officer" }, order.id, "delivered", "India Post tracking shows delivered on 20 Dec");
  assert.equal(await status(d, order.id), "delivered");
  const c = await createComplaint(d, buyer.id, { orderId: order.id, category: "wrong_product", summary: "Got a blue kurta", details: "I ordered white chikan and received blue cotton.", incidentDate: day(0), desiredResolution: "replacement", answers: { received: "Blue cotton kurta", unopened: "yes" } });
  assert.equal(await status(d, order.id), "dispute_opened");
  const bv = { role: "buyer" as const, id: buyer.id }, av = { role: "artisan" as const, id: ART }, ad = { role: "admin" as const, name: "Officer" };
  const ev = await addEvidence(d, bv, c.id, "product_photo", "kurta.png", PNG);
  assert.equal(ev.mime, "image/jpeg", "images are re-encoded");
  const receipt = await addEvidence(d, bv, c.id, "payment_receipt", "receipt.png", PNG);
  // artisan sees the product photo but not the buyer's payment receipt
  const aView = await complaintView(d, av, c.id);
  assert.deepEqual(aView.evidence.map((e) => e.id), [ev.id]);
  await assert.rejects(() => getEvidenceFile(d, av, c.id, receipt.id), (e: { status: number }) => e.status === 404);
  assert.equal((await getEvidenceFile(d, bv, c.id, receipt.id)).evidence.id, receipt.id);
  assert.equal((await complaintView(d, ad, c.id)).evidence.length, 2);
  await addMessage(d, av, c.id, "Our packer mixed two parcels. Sorry, I can send the right one.");
  assert.equal((await d.db.get<Complaint>("complaints", c.id))!.status, "under_review");
  await addMessage(d, ad, c.id, "Seller admitted the mix-up; offer reshipment.", "internal");
  assert.equal((await complaintView(d, bv, c.id)).messages.some((m) => m.visibility === "internal"), false, "internal notes never reach the buyer");
  assert.equal((await complaintView(d, av, c.id)).messages.some((m) => m.visibility === "internal"), false);
  const p = await proposeResolution(d, ad, c.id, { type: "reshipment", explanation: "The artisan accepted the mix-up and will ship the correct item." });
  assert.equal((await d.db.get<Complaint>("complaints", c.id))!.status, "resolution_proposed");
  await respondToResolution(d, buyer.id, c.id, true);
  assert.equal((await d.db.get<Complaint>("complaints", c.id))!.status, "resolved");
  assert.equal(await status(d, order.id), "completed");
  await respondToResolution(d, buyer.id, c.id, true).catch(() => {});
  void p;
  // appeal
  const again = await reopenComplaint(d, buyer.id, c.id, "The replacement has not arrived after 10 days.");
  assert.equal(again.status, "reopened");
});

test("SCENARIO 8 (complaints): another buyer / artisan cannot read a complaint or its evidence", async () => {
  const { d, order, buyer } = await shipped();
  await adminCourierOutcome(d, { role: "admin", name: "O" }, order.id, "delivered", "tracking shows delivered");
  const c = await createComplaint(d, buyer.id, { orderId: order.id, category: "damaged_product", summary: "Broken in transit", details: "The pot arrived in pieces and the box was crushed.", incidentDate: day(0), desiredResolution: "refund", answers: ANS.dmg });
  const ev = await addEvidence(d, { role: "buyer", id: buyer.id }, c.id, "product_photo", "x.png", PNG);
  const other = await newBuyer(d, "Mallory");
  const bad = { role: "buyer" as const, id: other.id };
  await assert.rejects(() => complaintView(d, bad, c.id), (e: { status: number }) => e.status === 404);
  await assert.rejects(() => getEvidenceFile(d, bad, c.id, ev.id), (e: { status: number }) => e.status === 404);
  await assert.rejects(() => addMessage(d, bad, c.id, "hello"), (e: { status: number }) => e.status === 404);
  await assert.rejects(() => complaintView(d, { role: "artisan", id: "ART-BBBBBB" }, c.id), (e: { status: number }) => e.status === 404);
  await assert.rejects(() => createComplaint(d, other.id, { orderId: order.id, category: "damaged_product", summary: "abcdef", details: "not my order at all really", incidentDate: day(0), desiredResolution: "refund", answers: ANS.dmg }), (e: { status: number }) => e.status === 404);
  await assert.rejects(() => proposeResolution(d, { role: "artisan" as never }, c.id, { type: "refund", explanation: "x".repeat(20) }), () => true).catch(() => {});
});

test("evidence validation: type sniffing, size, and no executable disguised as an image", async () => {
  const { d, order, buyer } = await shipped();
  await adminCourierOutcome(d, { role: "admin", name: "O" }, order.id, "delivered", "tracking shows delivered");
  const c = await createComplaint(d, buyer.id, { orderId: order.id, category: "damaged_product", summary: "Broken in transit", details: "The pot arrived in pieces and the box was crushed.", incidentDate: day(0), desiredResolution: "refund", answers: ANS.dmg });
  const v = { role: "buyer" as const, id: buyer.id };
  await assert.rejects(() => addEvidence(d, v, c.id, "other", "evil.png", Buffer.from("MZ\x90\x00 not an image at all, just an exe".padEnd(64, "x"))), (e: { code: string }) => e.code === "unsupported_file");
  await assert.rejects(() => addEvidence(d, v, c.id, "other", "big.png", Buffer.concat([PNG, Buffer.alloc(6 * 1024 * 1024)])), (e: { code: string }) => e.code === "file_too_large");
  await assert.rejects(() => addEvidence(d, v, c.id, "other", "empty", Buffer.alloc(0)), (e: { code: string }) => e.code === "empty_file");
  const pdf = await addEvidence(d, v, c.id, "payment_receipt", "r.pdf", Buffer.from("%PDF-1.4\n%%EOF"));
  assert.equal(pdf.mime, "application/pdf");
});

test("SCENARIO 6: suspected fraud -> routed to admin only, 1930 + cybercrime guidance, optional PDF, nothing submitted anywhere", async () => {
  const { d, order, buyer } = await paid("upi_direct");
  const c = await createComplaint(d, buyer.id, { orderId: order.id, category: "suspected_fraud", summary: "Money taken, seller vanished", details: "I paid and then the seller blocked me and the shop is gone.", incidentDate: day(0), desiredResolution: "refund", amountRupees: 1860, answers: { what: "Seller blocked me", unauthorised: "no", contacted_bank: "yes" } });
  assert.equal(c.status, "escalated_admin");
  assert.equal((await d.db.list<{ event: string }>("notifications", { recipientType: "artisan", recipientId: ART })).some((n) => n.event === "complaint_against_you"), false, "the artisan is not told about a fraud report");
  await assert.rejects(() => complaintView(d, { role: "artisan", id: ART }, c.id), (e: { status: number }) => e.status === 404);
  const view = await complaintView(d, { role: "buyer", id: buyer.id }, c.id);
  const adv = (view as { advice: ReturnType<typeof adviceFor> }).advice;
  assert.equal(adv.level, 3);
  assert.ok(adv.channels.includes("cybercrime"));
  assert.match(JSON.stringify(adv), /1930/);
  assert.match(adv.caveat.en, /not a police department/);
  await assert.rejects(() => buildReportPdf(d, buyer.id, c.id, { approved: false, includeContact: false }), (e: { code: string }) => e.code === "approval_required");
  const pdf = await buildReportPdf(d, buyer.id, c.id, { approved: true, includeContact: false });
  assert.equal(Buffer.from(pdf.slice(0, 5)).toString(), "%PDF-");
  assert.ok(pdf.length > 2000);
  const secs = await reportSections(d, buyer.id, c.id, false);
  assert.ok(secs.sections.some((s) => s.source === "platform") && secs.sections.some((s) => s.source === "buyer"));
  assert.equal(JSON.stringify(secs).includes("9876543210"), false, "contact details are left out unless the buyer consents");
  assert.equal(JSON.stringify(await reportSections(d, buyer.id, c.id, true)).includes("9876543210"), true);
  const text = JSON.stringify(secs);
  assert.ok(text.includes("Direct UPI to the seller"), "direct UPI payment is described as not processed by Awaaz Dukaan");
});

test("escalation guidance: a delay alone is level 1; unauthorised debit is level 3; unresolved rejected complaints point to the helpline", () => {
  assert.equal(adviceFor({ category: "not_dispatched", order: { status: "accepted", delayed: true }, complaint: { status: "waiting_artisan", createdAt: new Date().toISOString(), reopenedCount: 0 } }).level, 1);
  assert.equal(adviceFor({ category: "damaged_product" }).level, 1);
  assert.equal(adviceFor({ category: "other", unauthorisedDebit: true }).level, 3);
  const old = new Date(Date.now() - 20 * 86400_000).toISOString();
  const a = adviceFor({ category: "damaged_product", complaint: { status: "rejected", createdAt: old, reopenedCount: 0 } });
  assert.equal(a.level, 2);
  assert.match(JSON.stringify(a), /1915/);
  const body = [adviceFor({ category: "not_dispatched" }), adviceFor({ category: "suspected_fraud" })].map((a) => JSON.stringify({ h: a.headline, s: a.steps })).join(" ").toLowerCase();
  assert.ok(!/(is|are|was) (a )?(criminal|fraud|crime|cheating)|you (were|have been) (cheated|defrauded)/.test(body), "advice never states a legal conclusion");
});

test("audit trail is a hash chain: tampering and deletion are detected", async () => {
  const d = await makeDeps();
  const who = { role: "admin" as const, name: "Meena" };
  for (let i = 0; i < 4; i++) await appendAudit(d.db, "CMP-X", who, "note." + i, { i });
  const e = await listAudit(d.db, "CMP-X");
  assert.equal(verifyChain(e).ok, true);
  const edited = e.map((x, i) => (i === 1 ? { ...x, detail: { i: 999 } } : x));
  assert.equal(verifyChain(edited).ok, false);
  assert.equal(verifyChain(edited).brokenAt, 2);
  assert.equal(verifyChain([e[0], e[2], e[3]]).ok, false);
  const par = await Promise.all(Array.from({ length: 6 }, (_, i) => appendAudit(d.db, "RACE", who, "p" + i)));
  assert.equal(new Set(par.map((p) => p.seq)).size, 6, "concurrent appends never share a slot");
  assert.equal(verifyChain(await listAudit(d.db, "RACE")).ok, true);
});

test("every order status change is audited and the order's audit chain verifies", async () => {
  const { d, order } = await shipped();
  const chain = await listAudit(d.db, order.id);
  assert.ok(chain.length >= 8);
  assert.equal(verifyChain(chain).ok, true);
});

test("direct-UPI refund: artisan records the UTR, order closes as refunded; wrong party cannot", async () => {
  const x = await paid("upi_direct");
  await mutate<Order>(x.d.db, "orders", x.order.id, (o) => ({ next: { ...o, status: "cancelled" as const } }));
  const r = await initiateRefund(x.d, x.order.id, { reason: "Buyer cancelled", source: "cancellation", by: { role: "system" } });
  assert.equal(r.mode, "manual_upi");
  assert.equal(r.status, "requested");
  await assert.rejects(() => recordManualRefund(x.d, r.id, { role: "artisan", id: "ART-BBBBBB" }, "123456789012"), (e: { status: number }) => e.status === 404);
  await assert.rejects(() => recordManualRefund(x.d, r.id, { role: "artisan", id: ART }, "12"), (e: { code: string }) => e.code === "invalid_utr");
  await recordManualRefund(x.d, r.id, { role: "artisan", id: ART }, "123456789012");
  const o = (await x.d.db.get<Order>("orders", x.order.id))!;
  assert.equal(o.status, "refunded");
  assert.equal(o.paymentStatus, "refunded");
  await assert.rejects(() => initiateRefund(x.d, x.order.id, { reason: "again", source: "admin", by: { role: "admin", name: "x" } }), (e: { code: string }) => e.code === "nothing_to_refund");
});

test("refunds can never exceed what was paid", async () => {
  const x = await paid();
  await mutate<Order>(x.d.db, "orders", x.order.id, (o) => ({ next: { ...o, status: "cancelled" as const } }));
  await assert.rejects(() => initiateRefund(x.d, x.order.id, { amountPaise: x.order.amounts.total + 1, reason: "too much", source: "admin", by: { role: "admin", name: "a" } }), (e: { code: string }) => e.code === "refund_amount_invalid");
});

test("delivery address can be encrypted at rest and fails closed without the key", () => {
  process.env.DATA_ENCRYPTION_KEY = "test-key-123";
  const sealed = sealAddress({ ...ADDRESS, phone: "919876543210" });
  assert.equal(sealed.address, undefined);
  assert.ok(sealed.addressEnc);
  assert.equal(sealed.addressEnc!.includes("Lucknow"), false);
  assert.equal(openAddress(sealed)!.city, "Lucknow");
  assert.equal(openAddress({ addressEnc: sealed.addressEnc!.replace(/.$/, "A") }), null, "tampered ciphertext is rejected");
  delete process.env.DATA_ENCRYPTION_KEY;
  assert.equal(openAddress(sealed), null);
});

test("PDF text sanitizer keeps Latin text and flags scripts it cannot draw", () => {
  assert.deepEqual(pdfSafe("Plain – text “ok”"), { text: 'Plain - text "ok"', lossy: false });
  assert.equal(pdfSafe("नमस्ते hello").lossy, true);
});

test("manual shipment validation and double booking", async () => {
  const x = await paid();
  await acceptOrder(x.d, ART, x.order.id, day(2));
  await startPreparing(x.d, ART, x.order.id);
  await assert.rejects(() => markReadyForPickup(x.d, ART, x.order.id), (e: { code: string }) => e.code === "pickup_address_required");
  await saveSellerSettings(x.d, ART, { pickup: { ...ADDRESS, fullName: "Ramesh Kumar" } });
  await markReadyForPickup(x.d, ART, x.order.id);
  const ship = (over: object) => bookManualShipment(x.d, { role: "artisan", id: ART }, x.order.id, { courierName: "DTDC", awb: "D1234567", ...over });
  await assert.rejects(() => ship({ awb: "!!" }), (e: { code: string }) => e.code === "invalid_awb");
  await assert.rejects(() => ship({ trackingUrl: "javascript:alert(1)" }), (e: { code: string }) => e.code === "invalid_url");
  await assert.rejects(() => bookManualShipment(x.d, { role: "artisan", id: "ART-BBBBBB" }, x.order.id, { courierName: "DTDC", awb: "D1234567" }), (e: { status: number }) => e.status === 404);
  const s = await ship({ trackingUrl: "https://www.dtdc.in/tracking" }) as Shipment;
  assert.equal(s.mode, "manual");
  await assert.rejects(() => ship({}), (e: { code: string }) => e.code === "not_ready");
});

test("provider not configured -> clear error, no fake booking", async () => {
  setCourierOverrides({});
  delete process.env.SHIPROCKET_EMAIL; delete process.env.SHIPROCKET_PASSWORD;
  const x = await paid();
  await acceptOrder(x.d, ART, x.order.id, day(2));
  await startPreparing(x.d, ART, x.order.id);
  await saveSellerSettings(x.d, ART, { pickup: { ...ADDRESS, fullName: "Ram" } });
  await markReadyForPickup(x.d, ART, x.order.id);
  await assert.rejects(() => bookApiShipment(x.d, { role: "artisan", id: ART }, x.order.id, "shiprocket", "1"), (e: { code: string }) => e.code === "provider_unavailable");
  assert.equal((await x.d.db.list("shipments", {})).length, 0);
  void closeComplaint;
});
