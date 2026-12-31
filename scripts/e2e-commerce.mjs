// End-to-end check of the order / payment / shipping / complaint system against a RUNNING server.
// It talks to the app over HTTP exactly as a browser would, and runs a small LOCAL MOCK of Razorpay's API so the real
// payment code path (request building, auth header, signatures, refunds) is exercised without real credentials.
//
//   Terminal 1:  set RAZORPAY_API_BASE=http://127.0.0.1:4010/v1  (+ the vars in docs/COMMERCE.md), then  npm run build && npm start
//   Terminal 2:  BASE=http://localhost:3000 ADMIN_KEY=... RAZORPAY_KEY_SECRET=... RAZORPAY_WEBHOOK_SECRET=... node scripts/e2e-commerce.mjs
import assert from "node:assert/strict";
import http from "node:http";
import { createHmac, randomUUID } from "node:crypto";
import zlib from "node:zlib";

const BASE = (process.env.BASE || "http://localhost:3100").replace(/\/$/, "");
const ADMIN_KEY = process.env.ADMIN_KEY || "test-admin-key-123456";
const KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || "mock_secret_value";
const WH_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || "mock_webhook_secret";
const CRON = process.env.CRON_SECRET || "cron-secret-1234567890";
let passed = 0;
const step = async (name, fn) => { try { await fn(); passed++; console.log("  ✓", name); } catch (e) { console.error("  ✗", name, "\n   ", e.message.split("\n").join("\n    ")); process.exitCode = 1; throw e; } };

/* ---------- mock Razorpay ---------- */
const rzp = { links: new Map(), refunds: [], posts: [], n: 0 };
const mock = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const ok = req.headers.authorization === "Basic " + Buffer.from(`${process.env.RAZORPAY_KEY_ID || "rzp_test_mock"}:${KEY_SECRET}`).toString("base64");
    const send = (code, o) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (!ok) return send(401, { error: { description: "bad auth" } });
    const j = body ? JSON.parse(body) : {};
    let m;
    if (req.method === "POST" && req.url === "/v1/payment_links") {
      const id = "plink_" + ++rzp.n;
      rzp.posts.push(j);
      rzp.links.set(id, { id, reference_id: j.reference_id, amount: j.amount, amount_paid: 0, status: "created" });
      return send(200, { id, short_url: `https://rzp.test/${id}`, expire_by: j.expire_by });
    }
    if (req.method === "GET" && (m = req.url.match(/^\/v1\/payment_links\/(.+)$/))) { const l = rzp.links.get(m[1]); return l ? send(200, l) : send(404, { error: { description: "nf" } }); }
    if (req.method === "POST" && (m = req.url.match(/^\/v1\/payments\/(.+)\/refund$/))) { rzp.refunds.push({ payment: m[1], ...j }); return send(200, { id: "rfnd_" + rzp.refunds.length, status: "pending", amount: j.amount }); }
    send(404, {});
  });
});
await new Promise((r) => mock.listen(4010, "127.0.0.1", r));

/* ---------- helpers ---------- */
const call = async (method, path, { h = {}, body, form, raw } = {}) => {
  const res = await fetch(BASE + path, { method, redirect: "manual", headers: { ...(body ? { "content-type": "application/json" } : {}), ...h }, body: form ?? (body ? JSON.stringify(body) : raw) });
  const ct = res.headers.get("content-type") || "";
  const data = ct.includes("json") ? await res.json().catch(() => ({})) : ct.includes("pdf") || ct.includes("image") ? Buffer.from(await res.arrayBuffer()) : await res.text();
  return { s: res.status, d: data, res };
};
const B = (b) => ({ "x-buyer-id": b.id, "x-buyer-token": b.token });
const A = (a) => ({ "x-artisan-id": a.id, "x-artisan-token": a.token });
const ADM = { "x-admin-key": ADMIN_KEY, "x-admin-name": "E2E Officer" };
const sign = (s, k = WH_SECRET) => createHmac("sha256", k).update(s).digest("hex");
const ADDRESS = { fullName: "Asha Verma", phone: "9876543210", house: "12", street: "Gandhi Marg", city: "Lucknow", district: "Lucknow", state: "Uttar Pradesh", pin: "226001" };
const day = (n) => new Date(Date.now() + n * 86400_000 + 5.5 * 3600_000).toISOString().slice(0, 10);
const png = () => { // small valid PNG
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const ch = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const w = 64, h = 64, raw = Buffer.alloc((w * 3 + 1) * h, 120);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), ch("IHDR", ihdr), ch("IDAT", zlib.deflateSync(raw)), ch("IEND", Buffer.alloc(0))]);
};
const paidWebhook = (orderId, linkId, payId, amount, attempt = 1) => JSON.stringify({ event: "payment_link.paid", payload: { payment_link: { entity: { id: linkId, reference_id: `${orderId}.${attempt}`, amount, amount_paid: amount, status: "paid" } }, payment: { entity: { id: payId, amount, method: "upi", status: "captured" } } } });
const hook = (body, id = randomUUID(), sig) => call("POST", "/api/payments/razorpay/webhook", { raw: body, h: { "content-type": "application/json", "x-razorpay-signature": sig ?? sign(body), "x-razorpay-event-id": id } });
const order = async (b, id) => (await call("GET", `/api/orders/${id}`, { h: B(b) })).d;
const act = (a, id, body) => call("POST", `/api/artisan/orders/${id}/action`, { h: A(a), body });

console.log(`\nE2E against ${BASE}\n`);
let art, product, b1, b2, b3;
try {
  console.log("Setup");
  await step("register artisan, publish a signed product, set pickup address", async () => {
    const r = await call("POST", "/api/artisans", { body: { name: "E2E Ramesh (test)", district: "Lucknow", craft: "Chikankari", phone: "9000011111", upiId: "e2e.ramesh@okaxis" } });
    assert.equal(r.s, 201, JSON.stringify(r.d)); art = { id: r.d.artisan.id, token: r.d.token };
    const fd = new FormData(); fd.append("image", new Blob([png()], { type: "image/png" }), "x.png"); fd.append("text", "हाथ से बनी चिकनकारी कुर्ती। कीमत अठारह सौ रुपये।");
    const dr = await call("POST", "/api/draft", { h: A(art), form: fd }); assert.equal(dr.s, 200, JSON.stringify(dr.d));
    const pub = await call("POST", "/api/publish", { h: A(art), body: { draftId: dr.d.draftId, listing: { ...dr.d.listing, priceInr: 1800 } } });
    assert.equal(pub.s, 200, JSON.stringify(pub.d)); product = pub.d.id ?? pub.d.productId ?? pub.d.shopUrl.split("/").pop();
    const set = await call("PUT", "/api/artisan/settings", { h: A(art), body: { pickup: { ...ADDRESS, fullName: "Ramesh Kumar", phone: "9000011111" }, defaultDispatchDays: 4 } });
    assert.equal(set.s, 200, JSON.stringify(set.d));
  });
  await step("register three buyers (name + mobile)", async () => {
    const mk = async (n, p) => { const r = await call("POST", "/api/buyers", { body: { name: n, phone: p } }); assert.equal(r.s, 201); return { id: r.d.buyer.id, token: r.d.token }; };
    b1 = await mk("Asha Verma", "9876543210"); b2 = await mk("Mallory", "9123456780"); b3 = await mk("Priya Singh", "9988776655");
    assert.equal((await call("POST", "/api/buyers", { body: { name: "x", phone: "123" } })).s, 400);
  });

  console.log("\nScenario 1: successful purchase through the payment gateway");
  let o1, link1;
  await step("quote: server computes price; gateway + UPI offered; policy shown before paying", async () => {
    const q = await call("GET", `/api/checkout/quote?productId=${product}&qty=2`); assert.equal(q.s, 200);
    assert.equal(q.d.amounts.subtotal, 360000); assert.equal(q.d.amounts.total, 366000);
    assert.deepEqual(q.d.methods.map((m) => m.method).sort(), ["razorpay", "upi_direct"]);
    assert.ok(q.d.policy.length >= 5);
  });
  await step("place order -> Razorpay payment link created with correct paise amount and reference", async () => {
    const key = randomUUID();
    const r = await call("POST", "/api/orders", { h: B(b1), body: { productId: product, quantity: 2, address: ADDRESS, paymentMethod: "razorpay", idempotencyKey: key } });
    assert.equal(r.s, 201, JSON.stringify(r.d)); o1 = r.d.orderId; assert.equal(r.d.action.type, "redirect"); link1 = r.d.action.url.split("/").pop();
    const sent = rzp.posts.at(-1); assert.equal(sent.amount, 366000); assert.equal(sent.currency, "INR"); assert.equal(sent.reference_id, `${o1}.1`); assert.match(sent.callback_url, /\/api\/payments\/razorpay\/callback$/);
    const again = await call("POST", "/api/orders", { h: B(b1), body: { productId: product, quantity: 2, address: ADDRESS, paymentMethod: "razorpay", idempotencyKey: key } });
    assert.equal(again.d.orderId, o1, "double-click returns the same order"); assert.equal(again.d.replay, true);
    assert.equal((await call("GET", "/api/orders", { h: B(b1) })).d.orders.length, 1);
  });
  await step("an unpaid order is invisible to the artisan; client cannot tamper with price", async () => {
    assert.equal((await call("GET", `/api/artisan/orders/${o1}`, { h: A(art) })).s, 404);
    const t = await call("POST", "/api/orders", { h: B(b1), body: { productId: product, quantity: 1, address: ADDRESS, paymentMethod: "razorpay", idempotencyKey: randomUUID(), amounts: { total: 1 }, price: 1 } });
    assert.equal(t.s, 201); const od = await order(b1, t.d.orderId); assert.equal(od.order.amounts.total, 186000);
    await call("POST", `/api/orders/${t.d.orderId}/action`, { h: B(b1), body: { action: "cancel" } });
  });
  await step("forged webhook is rejected; genuine signed webhook confirms; duplicate is a no-op", async () => {
    const body = paidWebhook(o1, link1, "pay_E2E1", 366000);
    assert.equal((await hook(body, "e1", "0".repeat(64))).s, 401);
    assert.equal((await order(b1, o1)).order.status, "pending_payment");
    rzp.links.get(link1).status = "paid";
    const a = await hook(body, "evt_1"); assert.equal(a.s, 200); assert.equal(a.d.outcome, "confirmed");
    const dup = await hook(body, "evt_1"); assert.equal(dup.d.outcome, "duplicate_event");
    const dup2 = await hook(body, "evt_other"); assert.equal(dup2.d.outcome, "already_processed");
    const od = await order(b1, o1); assert.equal(od.order.status, "awaiting_acceptance"); assert.equal(od.order.paymentStatus, "paid");
    assert.equal(od.history.filter((h) => h.to === "payment_confirmed").length, 1);
  });
  await step("artisan: sees order with coarse address only; accepts with a dispatch date", async () => {
    const l = await call("GET", "/api/artisan/orders", { h: A(art) }); assert.equal(l.d.summary.awaitingAcceptance, 1);
    const d0 = await call("GET", `/api/artisan/orders/${o1}`, { h: A(art) }); assert.equal(d0.d.addressFull, false); assert.equal(d0.d.address.house, undefined); assert.equal(d0.d.buyer.phone, undefined);
    assert.equal((await act(art, o1, { action: "accept", dispatchDate: "2020-01-01" })).d.error, "date_in_past");
    const ok = await act(art, o1, { action: "accept", dispatchDate: day(3) }); assert.equal(ok.s, 200, JSON.stringify(ok.d));
    const d1 = await call("GET", `/api/artisan/orders/${o1}`, { h: A(art) }); assert.equal(d1.d.addressFull, true); assert.equal(d1.d.address.house, "12");
    assert.equal((await order(b1, o1)).order.dispatchBy.slice(0, 10), day(3));
  });
  await step("prepare -> ready needs pickup address (set) -> manual shipment -> buyer sees seller-reported tracking", async () => {
    assert.equal((await act(art, o1, { action: "prepare" })).s, 200);
    assert.equal((await act(art, o1, { action: "ready" })).s, 200);
    assert.equal((await act(art, o1, { action: "book_manual", courierName: "India Post", awb: "EE123456789IN", trackingUrl: "javascript:alert(1)" })).d.error, "invalid_url");
    const b = await act(art, o1, { action: "book_manual", courierName: "India Post", awb: "EE123456789IN", trackingUrl: "https://www.indiapost.gov.in/", handedOver: true }); assert.equal(b.s, 200, JSON.stringify(b.d));
    const od = await order(b1, o1); assert.equal(od.order.status, "shipped"); assert.equal(od.tracking.verified, false); assert.match(od.tracking.source, /Not verified/);
    assert.equal(od.shipment.awb, "EE123456789IN");
  });
  await step("artisan cannot declare delivery; buyer confirms receipt -> completed; settlement ledger recorded", async () => {
    assert.equal((await act(art, o1, { action: "track_update", step: "delivered" })).s, 200 /* coerced to in_transit, never delivered */);
    assert.notEqual((await order(b1, o1)).order.status, "delivered");
    const c = await call("POST", `/api/orders/${o1}/action`, { h: B(b1), body: { action: "confirm_receipt" } }); assert.equal(c.d.status, "completed");
    const od = await order(b1, o1); assert.equal(od.order.deliveryEvidence.source, "buyer_confirmation");
    assert.deepEqual(od.history.map((h) => h.to), ["pending_payment", "payment_confirmed", "awaiting_acceptance", "accepted", "preparing", "ready_for_pickup", "pickup_scheduled", "shipped", "in_transit", "delivered", "completed"]);
    const st = await call("GET", "/api/artisan/settlements", { h: A(art) }); assert.equal(st.d.holdsFunds, false); assert.equal(st.d.settlements[0].status, "eligible");
  });

  console.log("\nScenario 8: access control");
  await step("buyers, artisans and anonymous callers cannot read others' data", async () => {
    assert.equal((await call("GET", `/api/orders/${o1}`, { h: B(b2) })).s, 404);
    assert.equal((await call("GET", `/api/orders/${o1}`)).s, 401);
    assert.equal((await call("GET", `/api/orders/${o1}/image`, { h: B(b2) })).s, 404);
    assert.equal((await call("POST", `/api/orders/${o1}/action`, { h: B(b2), body: { action: "cancel" } })).s, 404);
    const other = await call("POST", "/api/artisans", { body: { name: "Other (test)", district: "Agra", craft: "Leather", phone: "9000022222" } });
    const art2 = { id: other.d.artisan.id, token: other.d.token };
    assert.equal((await call("GET", `/api/artisan/orders/${o1}`, { h: A(art2) })).s, 404);
    assert.equal((await act(art2, o1, { action: "reject", reason: "not mine to reject" })).s, 404);
    assert.equal((await call("GET", "/api/artisan/orders", { h: A(art2) })).d.orders.length, 0);
    assert.equal((await call("GET", "/api/artisan/orders", { h: { "x-artisan-id": art.id, "x-artisan-token": "wrong" } })).s, 401);
    for (const p of ["/api/admin/commerce", "/api/admin/commerce?view=orders"]) assert.equal((await call("GET", p)).s, 401);
    assert.equal((await call("GET", "/api/admin/commerce", { h: { "x-admin-key": "nope-nope-nope-nope" } })).s, 401);
    assert.equal((await call("POST", "/api/admin/commerce", { h: B(b1), body: { action: "run_sweeps" } })).s, 401);
    assert.equal((await call("GET", "/api/cron/sweep")).s, 401);
    assert.equal((await call("GET", "/api/orders/..%2F..%2Fetc", { h: B(b1) })).s, 404);
  });

  console.log("\nScenario 3: artisan rejects a paid order -> refund through the gateway");
  let o3;
  await step("buyer pays via the browser-return callback (signature + API check), artisan rejects with reason", async () => {
    const r = await call("POST", "/api/orders", { h: B(b2), body: { productId: product, quantity: 1, address: ADDRESS, paymentMethod: "razorpay", idempotencyKey: randomUUID() } });
    o3 = r.d.orderId; const link = r.d.action.url.split("/").pop(); const total = 186000;
    const q = (o) => new URLSearchParams(o).toString();
    const bad = await call("GET", "/api/payments/razorpay/callback?" + q({ razorpay_payment_link_id: link, razorpay_payment_link_reference_id: `${o3}.1`, razorpay_payment_link_status: "paid", razorpay_payment_id: "pay_FORGED", razorpay_signature: "f".repeat(64) }));
    assert.equal(bad.s, 303); assert.match(bad.res.headers.get("location"), /payment=unverified/); assert.equal((await order(b2, o3)).order.status, "pending_payment");
    const unpaid = await call("GET", "/api/payments/razorpay/callback?" + q({ razorpay_payment_link_id: link, razorpay_payment_link_reference_id: `${o3}.1`, razorpay_payment_link_status: "paid", razorpay_payment_id: "pay_E2E3", razorpay_signature: sign(`${link}|${o3}.1|paid|pay_E2E3`, KEY_SECRET) }));
    assert.match(unpaid.res.headers.get("location"), /payment=pending/, "valid signature but Razorpay's API says unpaid: not confirmed"); assert.equal((await order(b2, o3)).order.status, "pending_payment");
    rzp.links.get(link).status = "paid"; rzp.links.get(link).amount_paid = total;
    const good = await call("GET", "/api/payments/razorpay/callback?" + q({ razorpay_payment_link_id: link, razorpay_payment_link_reference_id: `${o3}.1`, razorpay_payment_link_status: "paid", razorpay_payment_id: "pay_E2E3", razorpay_signature: sign(`${link}|${o3}.1|paid|pay_E2E3`, KEY_SECRET) }));
    assert.match(good.res.headers.get("location"), /payment=confirmed/); assert.equal((await order(b2, o3)).order.status, "awaiting_acceptance");
    assert.equal((await act(art, o3, { action: "reject", reason: "no" })).d.error, "reason_required");
    assert.equal((await act(art, o3, { action: "reject", reason: "Out of fabric this month" })).s, 200);
  });
  await step("refund is requested from Razorpay for the exact amount; refund.processed webhook completes it", async () => {
    const od = await order(b2, o3); assert.equal(od.order.status, "refund_processing"); assert.equal(rzp.refunds.at(-1).amount, 186000); assert.equal(rzp.refunds.at(-1).payment, "pay_E2E3");
    const rf = od.refunds[0]; assert.equal(rf.status, "processing");
    const body = JSON.stringify({ event: "refund.processed", payload: { refund: { entity: { id: "rfnd_1", payment_id: "pay_E2E3", amount: 186000, notes: { refund_id: rf.id, order_id: o3 } } } } });
    assert.equal((await hook(body, "evt_rf")).s, 200); assert.equal((await hook(body, "evt_rf2")).s, 200);
    const done = await order(b2, o3); assert.equal(done.order.status, "refunded"); assert.equal(done.refunds.length, 1); assert.equal(done.refunds[0].status, "successful");
    const notes = (await call("GET", "/api/notifications", { h: B(b2) })).d.notifications.map((n) => n.event);
    for (const e of ["order_placed", "payment_confirmed", "order_rejected", "refund_initiated", "refund_completed"]) assert.ok(notes.includes(e), "missing notification " + e);
  });

  console.log("\nScenario 5: wrong product delivered -> evidence, artisan response, admin resolution, refund");
  let o5, c5;
  await step("order delivered (admin records courier evidence), buyer raises complaint with a photo", async () => {
    const r = await call("POST", "/api/orders", { h: B(b3), body: { productId: product, quantity: 1, address: ADDRESS, paymentMethod: "razorpay", idempotencyKey: randomUUID() } });
    o5 = r.d.orderId; const link = r.d.action.url.split("/").pop(); rzp.links.get(link).status = "paid"; rzp.links.get(link).amount_paid = 186000;
    await hook(paidWebhook(o5, link, "pay_E2E5", 186000), randomUUID());
    await act(art, o5, { action: "accept", dispatchDate: day(2) }); await act(art, o5, { action: "prepare" }); await act(art, o5, { action: "ready" });
    await act(art, o5, { action: "book_manual", courierName: "DTDC", awb: "D77712345", handedOver: true });
    const early = await call("POST", "/api/complaints", { h: B(b3), body: { orderId: o5, category: "wrong_product", summary: "Wrong item", details: "I got a different kurta than ordered.", incidentDate: day(0), desiredResolution: "replacement", answers: { received: "Blue", unopened: "yes" } } });
    assert.equal(early.d.error, "not_eligible", "cannot report a wrong product before delivery");
    const dl = await call("POST", "/api/admin/commerce", { h: ADM, body: { action: "courier_outcome", id: o5, outcome: "delivered", note: "DTDC tracking page shows delivered" } }); assert.equal(dl.s, 200, JSON.stringify(dl.d));
    const c = await call("POST", "/api/complaints", { h: B(b3), body: { orderId: o5, category: "wrong_product", summary: "Wrong item", details: "I got a different kurta than ordered.", incidentDate: day(0), desiredResolution: "replacement", amountRupees: 1860, answers: { received: "Blue", unopened: "yes" } } });
    assert.equal(c.s, 201, JSON.stringify(c.d)); c5 = c.d.complaintId; assert.equal(c.d.status, "waiting_artisan", "recorded as Open, then routed to the artisan for a response");
    assert.match(JSON.stringify((await call("GET", `/api/complaints/${c5}`, { h: B(b3) })).d.messages), /Open: complaint submitted/);
    assert.equal((await order(b3, o5)).order.status, "dispute_opened");
    assert.equal((await call("POST", "/api/complaints", { h: B(b3), body: { orderId: o5, category: "wrong_product", summary: "Again", details: "Same thing again here ok.", incidentDate: day(0), desiredResolution: "refund", answers: { received: "x", unopened: "yes" } } })).d.error, "duplicate_complaint");
    for (const [name, buf, kind] of [["wrong.png", png(), "product_photo"], ["receipt.png", png(), "payment_receipt"]]) { const fd = new FormData(); fd.append("file", new Blob([buf], { type: "image/png" }), name); fd.append("kind", kind); assert.equal((await call("POST", `/api/complaints/${c5}/evidence`, { h: B(b3), form: fd })).s, 201); }
    const bad = new FormData(); bad.append("file", new Blob([Buffer.from("MZ not an image")], { type: "image/png" }), "evil.png"); assert.equal((await call("POST", `/api/complaints/${c5}/evidence`, { h: B(b3), form: bad })).s, 415);
  });
  await step("artisan was notified, sees the product photo but not the payment receipt, and responds with proof", async () => {
    const n = (await call("GET", "/api/notifications", { h: A(art) })).d.notifications.map((x) => x.event); assert.ok(n.includes("complaint_against_you"));
    const v = await call("GET", `/api/complaints/${c5}`, { h: A(art) }); assert.equal(v.s, 200); assert.equal(v.d.role, "artisan");
    assert.deepEqual(v.d.evidence.map((e) => e.kind), ["product_photo"]); assert.equal(v.d.complaint.status, "waiting_artisan");
    const recId = (await call("GET", `/api/complaints/${c5}`, { h: B(b3) })).d.evidence.find((e) => e.kind === "payment_receipt").id;
    assert.equal((await call("GET", `/api/complaints/${c5}/evidence/${recId}`, { h: A(art) })).s, 404);
    assert.equal((await call("GET", `/api/complaints/${c5}/evidence/${recId}`, { h: B(b2) })).s, 404);
    assert.equal((await call("GET", `/api/complaints/${c5}/evidence/${recId}`)).s, 401);
    const file = await call("GET", `/api/complaints/${c5}/evidence/${recId}`, { h: B(b3) }); assert.equal(file.s, 200); assert.equal(file.res.headers.get("content-type"), "image/jpeg"); assert.equal(file.res.headers.get("cache-control"), "private, no-store"); assert.equal(file.res.headers.get("x-content-type-options"), "nosniff");
    assert.equal((await call("GET", `/api/complaints/${c5}`, { h: B(b2) })).s, 404);
    assert.equal((await call("POST", `/api/complaints/${c5}/message`, { h: A(art), body: { body: "Packer mixed two parcels, sorry. I can reship the right one." } })).s, 201);
    assert.equal((await call("GET", `/api/complaints/${c5}`, { h: A(art) })).d.complaint.status, "under_review");
  });
  await step("admin reviews both sides, adds an internal note (hidden from parties), decides a refund", async () => {
    const v = await call("GET", `/api/admin/commerce?view=complaint&id=${c5}`, { h: ADM }); assert.equal(v.s, 200); assert.equal(v.d.evidence.length, 2); assert.equal(v.d.auditVerified.ok, true);
    assert.equal((await call("POST", "/api/admin/commerce", { h: ADM, body: { action: "note", id: c5, body: "INTERNAL: artisan admitted fault" } })).s, 200);
    for (const h of [B(b3), A(art)]) assert.ok(!JSON.stringify((await call("GET", `/api/complaints/${c5}`, { h })).d.messages).includes("INTERNAL"));
    assert.equal((await call("POST", "/api/admin/commerce", { h: ADM, body: { action: "assign", id: c5, to: "Officer Meena" } })).s, 200);
    assert.equal((await call("POST", "/api/admin/commerce", { h: ADM, body: { action: "propose_resolution", id: c5, type: "refund", explanation: "short" } })).d.error, "explanation_required");
    const p = await call("POST", "/api/admin/commerce", { h: ADM, body: { action: "propose_resolution", id: c5, type: "refund", refundRupees: 1860, explanation: "Artisan confirmed the wrong item was sent; full refund approved." } }); assert.equal(p.s, 200, JSON.stringify(p.d));
    assert.equal((await call("GET", `/api/complaints/${c5}`, { h: B(b3) })).d.complaint.status, "resolution_proposed");
    const a = await call("POST", `/api/complaints/${c5}/respond`, { h: B(b3), body: { accept: true } }); assert.equal(a.s, 200, JSON.stringify(a.d));
    await call("POST", `/api/complaints/${c5}/respond`, { h: B(b3), body: { accept: true } });
    const od = await order(b3, o5); assert.equal(od.order.status, "refund_processing"); assert.equal(od.refunds.length, 1);
    assert.equal((await call("GET", `/api/complaints/${c5}`, { h: B(b3) })).d.complaint.status, "resolved");
  });
  await step("complaint report: preview first, PDF only after approval, contact details only with consent", async () => {
    const pv = await call("GET", `/api/complaints/${c5}/report?includeContact=0`, { h: B(b3) }); assert.equal(pv.s, 200);
    assert.ok(pv.d.sections.some((s) => s.source === "platform")); assert.ok(pv.d.sections.some((s) => s.source === "buyer")); assert.match(pv.d.disclaimer, /not an official police complaint, legal opinion or finding of fraud/);
    assert.ok(!JSON.stringify(pv.d).includes("9988776655"));
    assert.equal((await call("POST", `/api/complaints/${c5}/report`, { h: B(b3), body: { approved: false } })).d.error, "approval_required");
    const pdf = await call("POST", `/api/complaints/${c5}/report`, { h: B(b3), body: { approved: true, includeContact: true } }); assert.equal(pdf.s, 200); assert.equal(pdf.d.subarray(0, 5).toString(), "%PDF-"); assert.ok(pdf.d.length > 3000);
    assert.equal((await call("POST", `/api/complaints/${c5}/report`, { h: B(b2), body: { approved: true } })).s, 404);
  });

  console.log("\nScenario 6: suspected online financial fraud");
  await step("routed to our team only; guidance points to 1930 + cybercrime.gov.in; no police complaint is created", async () => {
    const c = await call("POST", "/api/complaints", { h: B(b1), body: { category: "suspected_fraud", summary: "Money gone, seller blocked me", details: "I paid someone for a product and they vanished and blocked me on WhatsApp.", incidentDate: day(0), desiredResolution: "refund", amountRupees: 2500, answers: { what: "Seller blocked me", unauthorised: "yes", contacted_bank: "no" }, transactionRef: "412345678901" } });
    assert.equal(c.s, 201, JSON.stringify(c.d));
    const v = await call("GET", `/api/complaints/${c.d.complaintId}`, { h: B(b1) }); assert.equal(v.d.complaint.status, "escalated_admin"); assert.equal(v.d.advice.level, 3);
    const txt = JSON.stringify(v.d.advice); assert.match(txt, /1930/); assert.match(txt, /cybercrime\.gov\.in/); assert.match(txt, /bank/i); assert.match(v.d.advice.caveat.en, /not a police department/);
    assert.equal((await call("GET", `/api/complaints/${c.d.complaintId}`, { h: A(art) })).s, 404, "the seller is not told about fraud reports");
  });

  console.log("\nDirect UPI (no gateway): buyer reports payment, artisan confirms");
  await step("UTR validated and unique; artisan confirms; order proceeds; refund is a manual seller obligation", async () => {
    const r = await call("POST", "/api/orders", { h: B(b1), body: { productId: product, quantity: 1, address: ADDRESS, paymentMethod: "upi_direct", idempotencyKey: randomUUID() } });
    assert.equal(r.d.action.type, "upi_direct"); const id = r.d.orderId; const od = await order(b1, id);
    assert.match(od.upi.link, /^upi:\/\/pay\?pa=e2e\.ramesh%40okaxis&pn=.*&am=1860\.00&cu=INR/); assert.equal(od.upi.amountPaise, 186000);
    assert.equal((await call("POST", `/api/orders/${id}/action`, { h: B(b1), body: { action: "upi_reference", utr: "12" } })).d.error, "invalid_utr");
    assert.equal((await call("POST", `/api/orders/${id}/action`, { h: B(b1), body: { action: "upi_reference", utr: "412345670000" } })).s, 200);
    assert.equal((await call("GET", "/api/artisan/orders", { h: A(art) })).d.orders.find((o) => o.id === id).needsPaymentConfirm, true);
    assert.equal((await act(art, id, { action: "confirm_payment", received: true })).s, 200);
    const o = await order(b1, id); assert.equal(o.order.status, "awaiting_acceptance"); assert.equal(o.payments[0].verification, "seller_confirmed");
    await call("POST", `/api/orders/${id}/action`, { h: B(b1), body: { action: "cancel", reason: "changed mind" } });
    const c = await order(b1, id); assert.equal(c.order.status, "refund_initiated"); assert.equal(c.refunds[0].mode, "manual_upi"); assert.equal(c.refunds[0].status, "requested");
    assert.equal((await act(art, id, { action: "record_refund", refundId: c.refunds[0].id, utr: "999988887777" })).s, 200);
    assert.equal((await order(b1, id)).order.status, "refunded");
  });

  console.log("\nAdmin desk");
  await step("overview, filters, order detail with a verified audit chain, deadline sweeps, cron endpoint", async () => {
    const ov = await call("GET", "/api/admin/commerce?view=overview", { h: ADM }); assert.equal(ov.s, 200); assert.ok(ov.d.overview.totalOrders >= 5); assert.equal(ov.d.config.gateway, true);
    const ol = await call("GET", `/api/admin/commerce?view=orders&artisanId=${art.id}&status=completed`, { h: ADM }); assert.equal(ol.d.orders.length, 1); assert.equal(ol.d.orders[0].id, o1);
    const od = await call("GET", `/api/admin/commerce?view=order&id=${o1}`, { h: ADM }); assert.equal(od.d.auditVerified.ok, true); assert.ok(od.d.audit.length >= 8); assert.equal(od.d.address.city, "Lucknow");
    assert.equal((await call("GET", "/api/admin/commerce?view=complaints", { h: ADM })).d.complaints.length, 2);
    assert.equal((await call("GET", "/api/admin/commerce?view=payments", { h: ADM })).d.settlements.length >= 3, true);
    assert.equal((await call("POST", "/api/admin/commerce", { h: ADM, body: { action: "run_sweeps" } })).s, 200);
    assert.equal((await call("GET", "/api/cron/sweep", { h: { authorization: "Bearer " + CRON } })).s, 200);
    assert.equal((await call("POST", "/api/admin/commerce", { h: ADM, body: { action: "delete_order", id: o1 } })).d.error, "unknown_action", "there is no way to delete order history");
    const adminAudit = await call("GET", "/api/admin/commerce?view=audit", { h: ADM }); assert.equal(adminAudit.d.verified.ok, true); assert.ok(adminAudit.d.audit.some((a) => a.actorName === "E2E Officer"));
  });

  console.log("\nPages and headers");
  await step("every new page renders; official government details are present; CSP is intact", async () => {
    for (const p of [`/checkout/${product}`, "/my-orders", `/my-orders/${o1}`, "/buyer-protection", "/buyer-protection/new", "/government-help", "/dashboard/orders", `/dashboard/orders/${o1}`, "/dashboard/order-settings", "/dashboard/earnings", "/notifications", "/admin/commerce", `/complaints/${c5}`, `/refunds/${o3}`]) {
      const r = await call("GET", p); assert.equal(r.s, 200, p); assert.match(r.d, /<html/);
    }
    const sp = await call("GET", `/shop/${product}`); assert.match(sp.d, new RegExp(`/checkout/${product}`)); assert.match(sp.d, /WhatsApp/);
    const gov = (await call("GET", "/government-help")).d; for (const s of ["1915", "8800001915", "consumerhelpline.gov.in", "1930", "cybercrime.gov.in", "112"]) assert.ok(gov.includes(s), s);
    const bp = (await call("GET", "/buyer-protection")).d; assert.match(bp, /Your order\. Your money\. Your rights\./);
    const csp = sp.res.headers.get("content-security-policy"); assert.match(csp, /connect-src 'self'/); assert.ok(!csp.includes("razorpay"), "no third-party scripts were allowed");
    assert.equal((await call("GET", "/verify/" + product)).s, 200, "existing verification page still works");
    assert.equal((await call("GET", "/api/health")).s, 200);
  });
  console.log(`\nAll ${passed} end-to-end checks passed.\n`);
} catch {
  console.error(`\nStopped after ${passed} passing checks.\n`);
} finally {
  mock.close();
}
