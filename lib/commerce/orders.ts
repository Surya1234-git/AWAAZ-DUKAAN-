import { appendAudit } from "./audit.ts";
import { sealAddress, openAddress, validateAddress, coarseAddress } from "./address.ts";
import { mutate } from "./db.ts";
import { bpsOf, formatInr, type Paise } from "./money.ts";
import { notify } from "./notify.ts";
import { artisanOwns, buyerOwns, historyOp, links, SYSTEM, transition, type Deps } from "./orderCore.ts";
import { snapshotPolicy, policyStatements, type Policy } from "./policy.ts";
import { availableMethods, gatewayConfigured, type MethodInfo } from "./providers.ts";
import { startCharge, type PaymentAction, paymentIdFor } from "./payments.ts";
import { startRefundFlow } from "./refunds.ts";
import type { ArtisanInfo } from "./ports.ts";
import type { Address, Buyer, Order, OrderHistory, OrderItem, Payment, PaymentMethod, ProductSettings, Refund, SellerSettings, Shipment } from "./types.ts";
import { addHours, CommerceError, clean, detId, fail, nowIso } from "./util.ts";

/* ------------------------------ pricing and quotes ------------------------------ */
export function computeAmounts(p: Policy, unitPaise: Paise, qty: number) {
  const subtotal = unitPaise * qty;
  const shipping = p.freeShippingAbovePaise !== null && subtotal >= p.freeShippingAbovePaise ? 0 : p.shippingFlatPaise;
  const tax = bpsOf(subtotal, p.taxBps);
  const discount = 0;
  return { subtotal, shipping, tax, discount, total: subtotal + shipping + tax - discount };
}

export async function quote(d: Deps, productId: string, qtyRaw: number) {
  const product = await d.dir.getProduct(productId);
  if (!product || !product.published) fail("product_unavailable", 404);
  const artisan = await d.dir.getArtisan(product!.artisanId);
  if (!artisan) fail("product_unavailable", 404);
  const qty = Number.isInteger(qtyRaw) ? Math.min(Math.max(qtyRaw, 1), d.policy.maxQtyPerOrder) : 1;
  const ps = await d.db.get<ProductSettings>("product_settings", productId);
  const amounts = computeAmounts(d.policy, product!.priceInr * 100, qty);
  const methods = availableMethods(d, artisan!, amounts.total);
  return {
    product: { id: product!.id, title_hi: product!.title_hi, title_en: product!.title_en, unitPricePaise: product!.priceInr * 100 },
    artisan: { id: artisan!.id, name: artisan!.name, district: artisan!.district, verified: artisan!.verified },
    quantity: qty,
    maxQuantity: Math.min(d.policy.maxQtyPerOrder, ps?.stock ?? d.policy.maxQtyPerOrder),
    stock: ps?.stock ?? null,
    amounts,
    methods,
    policy: policyStatements(snapshotPolicy(d.policy), { gateway: gatewayConfigured() }),
    policyVersion: d.policy.version,
  };
}

/* ------------------------------ order creation ------------------------------ */
async function snapshotImage(d: Deps, orderId: string, productId: string): Promise<boolean> {
  try {
    const img = await d.dir.getProductImage(productId);
    if (!img) return false;
    const sharp = (await import("sharp")).default;
    const bytes = await sharp(img.bytes).rotate().resize({ width: 640, withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
    await d.db.putBlob("orderimg", orderId, bytes, "image/jpeg");
    return true;
  } catch (e) {
    console.warn("[order] image snapshot failed:", (e as Error).message);
    return false;
  }
}

export type CreateOrderInput = { productId: string; quantity: number; address: unknown; paymentMethod: PaymentMethod; idempotencyKey: string };

export async function createOrder(d: Deps, buyer: Buyer, input: CreateOrderInput, baseUrl: string): Promise<{ order: Order; action: PaymentAction; replay: boolean }> {
  const key = clean(input.idempotencyKey, 80);
  if (key.length < 8) fail("idempotency_key_required", 400);
  const id = detId("AWZ", "order", buyer.id, key);
  const prior = await d.db.get<Order>("orders", id);
  if (prior) return { order: prior, action: await currentAction(d, prior), replay: true };

  const address = validateAddress(input.address);
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > d.policy.maxQtyPerOrder) fail("invalid_quantity", 400);
  const product = await d.dir.getProduct(clean(input.productId, 40));
  if (!product || !product.published) fail("product_unavailable", 404);
  const artisan = (await d.dir.getArtisan(product!.artisanId)) as ArtisanInfo | null;
  if (!artisan) fail("product_unavailable", 404);
  const ps = await d.db.get<ProductSettings>("product_settings", product!.id);
  if (ps?.stock !== undefined && input.quantity > ps.stock) fail("out_of_stock", 409, ps.stock === 0 ? "This item is sold out." : `Only ${ps.stock} left.`);

  const unit = product!.priceInr * 100;
  const amounts = computeAmounts(d.policy, unit, input.quantity);
  const methods: MethodInfo[] = availableMethods(d, artisan!, amounts.total);
  if (!methods.some((m) => m.method === input.paymentMethod)) fail("payment_method_unavailable", 400, "That payment method is not available for this order.");

  const at = nowIso();
  const item: OrderItem = { productId: product!.id, title_hi: product!.title_hi, title_en: product!.title_en, quantity: input.quantity, unitPricePaise: unit, productSignature: product!.signature, productKeyId: product!.keyId };
  const snap = await snapshotImage(d, id, product!.id);
  const order: Order = {
    id, version: 1, createdAt: at, updatedAt: at,
    buyerId: buyer.id, artisanId: artisan!.id, items: [item], amounts,
    ...sealAddress(address),
    status: "pending_payment", paymentStatus: "unpaid", paymentMethod: input.paymentMethod,
    acceptBy: addHours(at, d.policy.paymentWindowMinutes / 60 + d.policy.acceptWithinHours),
    delayed: false, openComplaints: 0, historySeq: 1, policy: snapshotPolicy(d.policy), idempotencyKey: key, snapshotImage: snap,
  };
  const pay: Payment = {
    id: paymentIdFor(id), version: 1, createdAt: at, updatedAt: at, orderId: id, method: input.paymentMethod,
    provider: input.paymentMethod === "razorpay" ? "razorpay" : input.paymentMethod, status: "initiated",
    amountPaise: amounts.total, currency: "INR", attempt: 1, verification: "none",
  };
  try {
    await d.db.batch([
      { kind: "insert", coll: "orders", doc: order },
      historyOp(order, null, "pending_payment", { role: "buyer", id: buyer.id, name: buyer.name }, "Order created"),
      { kind: "insert", coll: "payments", doc: pay },
    ]);
  } catch (e) {
    if (e instanceof CommerceError && e.code === "conflict") {
      const again = await d.db.get<Order>("orders", id); // a concurrent double-click got there first
      if (again) return { order: again, action: await currentAction(d, again), replay: true };
    }
    throw e;
  }
  await appendAudit(d.db, id, { role: "buyer", id: buyer.id }, "order.created", { totalPaise: amounts.total, method: input.paymentMethod }).catch(() => {});
  await notify(d.db, { to: { type: "buyer", id: buyer.id }, event: "order_placed", orderId: id, link: links.buyer(id), title: { en: "Order placed", hi: "ऑर्डर दर्ज हुआ" }, body: { en: `${item.title_en}: ${formatInr(amounts.total)}. ${input.paymentMethod === "cod" ? "Pay on delivery." : "Complete the payment to confirm it."}`, hi: `${item.title_en}: ${formatInr(amounts.total)}। ${input.paymentMethod === "cod" ? "डिलीवरी पर भुगतान करें।" : "पक्का करने के लिए भुगतान पूरा कीजिए।"}` } });
  const action = await startCharge(d, order, { name: buyer.name, phone: buyer.phone }, baseUrl);
  return { order: (await d.db.get<Order>("orders", id))!, action, replay: false };
}

async function currentAction(d: Deps, o: Order): Promise<PaymentAction> {
  if (o.status !== "pending_payment") return { type: o.paymentMethod === "cod" ? "cod" : "upi_direct" };
  const pay = await d.db.get<Payment>("payments", paymentIdFor(o.id));
  if (o.paymentMethod === "upi_direct") return { type: "upi_direct" };
  if (pay?.paymentUrl && pay.status === "pending") return { type: "redirect", url: pay.paymentUrl, expiresAt: addHours(o.createdAt, o.policy.paymentWindowMinutes / 60) };
  return { type: "unavailable", reason: "Payment has not been started or did not go through. Use “Pay now” to try again." };
}

/** Buyer taps "Pay now" again on an unpaid order (a failed or expired payment link). */
export async function retryPayment(d: Deps, buyer: Buyer, orderId: string, baseUrl: string): Promise<PaymentAction> {
  const o = await d.db.get<Order>("orders", orderId);
  if (!o) throw new CommerceError("not_found", 404);
  buyerOwns(o, buyer.id);
  if (o.status !== "pending_payment" || o.paymentMethod !== "razorpay") fail("not_applicable", 409);
  return startCharge(d, o, { name: buyer.name, phone: buyer.phone }, baseUrl);
}

/* ------------------------------ role-scoped views ------------------------------ */
export type OrderBundle = { order: Order; history: OrderHistory[]; payments: Payment[]; refunds: Refund[]; shipment: Shipment | null };

export async function bundle(d: Deps, o: Order): Promise<OrderBundle> {
  const [history, payments, refunds, shipments] = await Promise.all([
    d.db.list<OrderHistory>("order_history", { orderId: o.id }, { oldestFirst: true }),
    d.db.list<Payment>("payments", { orderId: o.id }, { oldestFirst: true }),
    d.db.list<Refund>("refunds", { orderId: o.id }, { oldestFirst: true }),
    d.db.list<Shipment>("shipments", { orderId: o.id }, { limit: 1 }),
  ]);
  return { order: o, history, payments, refunds, shipment: shipments[0] ?? null };
}

const stripOrder = (o: Order) => {
  const { address: _a, addressEnc: _e, idempotencyKey: _k, ...rest } = o;
  void _a; void _e; void _k;
  return rest;
};

export async function buyerView(d: Deps, o: Order) {
  const b = await bundle(d, o);
  const artisan = await d.dir.getArtisan(o.artisanId);
  return {
    ...b,
    order: stripOrder(o),
    address: openAddress(o),
    artisan: artisan ? { id: artisan.id, name: artisan.name, district: artisan.district, craft: artisan.craft, verified: artisan.verified } : null,
    payments: b.payments.map(publicPayment),
  };
}

const publicPayment = (p: Payment) => ({ id: p.id, method: p.method, status: p.status, amountPaise: p.amountPaise, paidAt: p.paidAt, verification: p.verification, methodDetail: p.methodDetail, paymentUrl: p.status === "pending" ? p.paymentUrl : undefined, utr: p.utr, failureReason: p.failureReason });

/** What an artisan sees. The buyer's full address and phone appear only once the artisan has accepted the order. */
export async function artisanView(d: Deps, o: Order) {
  const b = await bundle(d, o);
  const addr = openAddress(o);
  const accepted = Boolean(o.dispatchBy) && !["cancelled", "rejected"].includes(o.status);
  return {
    ...b,
    order: stripOrder(o),
    buyer: addr ? (accepted ? { name: addr.fullName, phone: addr.phone } : { name: addr.fullName.split(" ")[0] }) : null,
    address: addr ? (accepted ? addr : coarseAddress(addr)) : null,
    addressFull: accepted,
    payments: b.payments.map((p) => ({ id: p.id, method: p.method, status: p.status, amountPaise: p.amountPaise, verification: p.verification, utr: p.status === "verification_pending" ? p.utr : undefined })),
  };
}

export async function adminView(d: Deps, o: Order) {
  const b = await bundle(d, o);
  return { ...b, order: stripOrder(o), address: openAddress(o) };
}

export async function getBuyerOrder(d: Deps, buyerId: string, id: string): Promise<Order> {
  const o = await d.db.get<Order>("orders", id).catch(() => null);
  if (!o || o.buyerId !== buyerId) throw new CommerceError("not_found", 404);
  return o;
}
/**
 * Unpaid orders are invisible to artisans, with one exception: a direct-UPI order where the buyer says they have paid.
 * The artisan has to see that one, because only they can confirm the money arrived.
 */
export const visibleToArtisan = (o: Order): boolean => o.status !== "pending_payment" || (o.paymentMethod === "upi_direct" && o.paymentStatus === "verification_pending");

export async function getArtisanOrder(d: Deps, artisanId: string, id: string): Promise<Order> {
  const o = await d.db.get<Order>("orders", id).catch(() => null);
  if (!o || o.artisanId !== artisanId || !visibleToArtisan(o)) throw new CommerceError("not_found", 404);
  return o;
}

export const listBuyerOrders = (d: Deps, buyerId: string) => d.db.list<Order>("orders", { buyerId }, { limit: 200 });
/** Artisans never see orders that are still unpaid (except a direct-UPI payment waiting for their confirmation). */
export const listArtisanOrders = async (d: Deps, artisanId: string) => (await d.db.list<Order>("orders", { artisanId }, { limit: 500 })).filter(visibleToArtisan);

export const orderSummaryRow = (o: Order) => {
  const { address: _a, addressEnc: _e, idempotencyKey: _k, ...r } = o;
  void _a; void _e; void _k;
  return r;
};

/* ------------------------------ artisan actions ------------------------------ */
/** "YYYY-MM-DD" is read as the end of that day in India (IST). */
export function parseDispatchDate(s: string, now: string, maxDays: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) fail("invalid_date", 400, "Dispatch date must look like 2026-12-24.");
  const t = Date.parse(`${s}T23:59:59+05:30`);
  if (!Number.isFinite(t)) fail("invalid_date", 400);
  if (t < Date.parse(now)) fail("date_in_past", 400, "Dispatch date cannot be in the past.");
  if (t > Date.parse(now) + maxDays * 86_400_000) fail("date_too_far", 400, `Dispatch date must be within ${maxDays} days.`);
  return new Date(t).toISOString();
}

export async function acceptOrder(d: Deps, artisanId: string, orderId: string, dispatchDate: string): Promise<Order> {
  const dispatchBy = parseDispatchDate(dispatchDate, nowIso(), d.policy.maxDispatchDays);
  const o = await transition(d, orderId, "accepted", { role: "artisan", id: artisanId }, {
    guard: (x) => {
      artisanOwns(x, artisanId);
      if (!["paid", "cod_due"].includes(x.paymentStatus)) fail("payment_not_confirmed", 409, "Payment has not been confirmed yet.");
    },
    patch: () => ({ dispatchBy, delayed: false }),
    note: `Promised dispatch by ${dispatchDate}`,
  });
  const ps = await d.db.get<ProductSettings>("product_settings", o.items[0].productId);
  if (ps?.stock !== undefined) await mutate<ProductSettings>(d.db, "product_settings", ps.id, (cur) => ({ next: { ...cur, stock: Math.max(0, (cur.stock ?? 0) - o.items[0].quantity), updatedAt: nowIso() } })).catch(() => {});
  return o;
}

export async function rejectOrder(d: Deps, artisanId: string, orderId: string, reason: string): Promise<Order> {
  const why = clean(reason, 300);
  if (why.length < 5) fail("reason_required", 400, "Please give a reason (at least a few words).");
  const o = await transition(d, orderId, "rejected", { role: "artisan", id: artisanId }, {
    guard: (x) => artisanOwns(x, artisanId),
    patch: () => ({ rejection: { reason: why, at: nowIso() } }),
    note: why,
  });
  await startRefundFlow(d, orderId, `Rejected by the artisan: ${why}`, "rejection", SYSTEM);
  return (await d.db.get<Order>("orders", o.id))!;
}

export const startPreparing = (d: Deps, artisanId: string, orderId: string) =>
  transition(d, orderId, "preparing", { role: "artisan", id: artisanId }, { guard: (x) => artisanOwns(x, artisanId) });

export const markReadyForPickup = async (d: Deps, artisanId: string, orderId: string) => {
  const s = await d.db.get<SellerSettings>("seller_settings", artisanId);
  if (!s?.pickup) fail("pickup_address_required", 409, "Add your pickup address in Order settings first.");
  return transition(d, orderId, "ready_for_pickup", { role: "artisan", id: artisanId }, { guard: (x) => artisanOwns(x, artisanId) });
};

/** Artisan cancels after accepting (e.g. cannot make it). Buyer is refunded; it is visible to admins. */
export async function artisanCancel(d: Deps, artisanId: string, orderId: string, reason: string): Promise<Order> {
  const why = clean(reason, 300);
  if (why.length < 5) fail("reason_required", 400);
  await transition(d, orderId, "cancelled", { role: "artisan", id: artisanId }, { guard: (x) => artisanOwns(x, artisanId), patch: () => ({ cancelReason: why }), note: why });
  await startRefundFlow(d, orderId, `Cancelled by the artisan: ${why}`, "cancellation", SYSTEM);
  return (await d.db.get<Order>("orders", orderId))!;
}

/* ------------------------------ buyer actions ------------------------------ */
export async function buyerCancel(d: Deps, buyerId: string, orderId: string, reason: string): Promise<Order> {
  const why = clean(reason, 300) || "Cancelled by buyer";
  const cur = await getBuyerOrder(d, buyerId, orderId);
  const who = { role: "buyer" as const, id: buyerId };
  if (["pending_payment", "payment_confirmed", "awaiting_acceptance"].includes(cur.status)) {
    await transition(d, orderId, "cancelled", who, { guard: (x) => buyerOwns(x, buyerId), patch: () => ({ cancelReason: why }), note: why });
    await startRefundFlow(d, orderId, `Cancelled by the buyer: ${why}`, "cancellation", SYSTEM);
    return (await d.db.get<Order>("orders", orderId))!;
  }
  if (["accepted", "preparing", "ready_for_pickup", "pickup_scheduled"].includes(cur.status)) {
    return transition(d, orderId, "cancellation_requested", who, {
      guard: (x) => buyerOwns(x, buyerId),
      patch: (x) => ({ statusBeforeCancel: x.status, cancelRequest: { by: "buyer", reason: why, at: nowIso() } }),
      note: why,
    });
  }
  fail("cannot_cancel", 409, "This order has already been shipped or closed, so it cannot be cancelled. If something is wrong, use the Buyer Protection Centre.");
}

/** Artisan or admin answers a cancellation request. Declining returns the order to where it was. */
export async function respondCancellation(d: Deps, actor: { role: "artisan" | "admin"; id?: string; name?: string }, orderId: string, approve: boolean, note: string): Promise<Order> {
  const cur = await d.db.get<Order>("orders", orderId);
  if (!cur) throw new CommerceError("not_found", 404);
  if (actor.role === "artisan") artisanOwns(cur, actor.id ?? "");
  if (cur.status !== "cancellation_requested") fail("not_applicable", 409);
  const n = clean(note, 300);
  if (approve) {
    await transition(d, orderId, "cancelled", actor, { patch: (x) => ({ cancelReason: x.cancelRequest?.reason ?? "Cancellation approved" }), note: n || "Cancellation approved" });
    await startRefundFlow(d, orderId, "Cancellation approved", "cancellation", SYSTEM);
  } else {
    await transition(d, orderId, cur.statusBeforeCancel!, actor, { note: n || "Cancellation declined" });
    await notify(d.db, { to: { type: "buyer", id: cur.buyerId }, event: "cancel_declined", orderId, link: links.buyer(orderId), title: { en: "Cancellation declined", hi: "रद्दीकरण अस्वीकार" }, body: { en: `The artisan declined${n ? ": " + n : ""}. If you think this is unfair, raise a complaint from the order page.`, hi: `कारीगर ने मना किया${n ? ": " + n : ""}। अनुचित लगे तो ऑर्डर पेज से शिकायत दर्ज कीजिए।` } });
  }
  return (await d.db.get<Order>("orders", orderId))!;
}

/** Buyer confirms receipt. If the courier has not reported delivery (manual tracking), this is recorded as buyer-confirmed delivery. */
export async function confirmReceipt(d: Deps, buyerId: string, orderId: string): Promise<Order> {
  const cur = await getBuyerOrder(d, buyerId, orderId);
  const who = { role: "buyer" as const, id: buyerId };
  if (["shipped", "in_transit", "out_for_delivery", "delivery_failed"].includes(cur.status)) {
    await transition(d, orderId, "delivered", who, { guard: (x) => buyerOwns(x, buyerId), patch: () => ({ deliveredAt: nowIso(), deliveryEvidence: { source: "buyer_confirmation", at: nowIso() } }), note: "Buyer confirmed receipt" });
  }
  return transition(d, orderId, "completed", who, { guard: (x) => buyerOwns(x, buyerId), patch: () => ({ completedAt: nowIso() }), note: "Buyer confirmed receipt" });
}

/* ------------------------------ seller and product settings ------------------------------ */
export async function saveSellerSettings(d: Deps, artisanId: string, input: { pickup?: unknown; defaultDispatchDays?: unknown }): Promise<SellerSettings> {
  const cur = await d.db.get<SellerSettings>("seller_settings", artisanId);
  const pickup: Address | undefined = input.pickup ? validateAddress(input.pickup) : cur?.pickup;
  const days = Number(input.defaultDispatchDays);
  const defaultDispatchDays = Number.isInteger(days) && days >= 1 && days <= d.policy.maxDispatchDays ? days : cur?.defaultDispatchDays;
  const doc: SellerSettings = { id: artisanId, version: cur?.version ?? 1, createdAt: cur?.createdAt ?? nowIso(), pickup, defaultDispatchDays, updatedAt: nowIso() };
  if (!cur) await d.db.insertIfAbsent("seller_settings", doc);
  else await mutate<SellerSettings>(d.db, "seller_settings", artisanId, (c) => ({ next: { ...c, pickup, defaultDispatchDays, updatedAt: nowIso() } }));
  return doc;
}

export async function setStock(d: Deps, artisanId: string, productId: string, stock: number | null): Promise<void> {
  const p = await d.dir.getProduct(productId);
  if (!p || p.artisanId !== artisanId) throw new CommerceError("not_found", 404);
  if (stock !== null && (!Number.isInteger(stock) || stock < 0 || stock > 10_000)) fail("invalid_stock", 400);
  const cur = await d.db.get<ProductSettings>("product_settings", productId);
  const value = stock === null ? undefined : stock;
  if (!cur) await d.db.insertIfAbsent("product_settings", { id: productId, version: 1, createdAt: nowIso(), stock: value, updatedAt: nowIso() });
  else await mutate<ProductSettings>(d.db, "product_settings", productId, (c) => ({ next: { ...c, stock: value, updatedAt: nowIso() } }));
}

/** Admin cancels an order (for example after a complaint decision or a payment problem). The buyer is refunded if money was paid. */
export async function adminCancelOrder(d: Deps, admin: { role: "admin"; name?: string }, orderId: string, reason: string): Promise<Order> {
  const why = clean(reason, 300);
  if (why.length < 5) fail("reason_required", 400, "Record why you are cancelling.");
  await transition(d, orderId, "cancelled", admin, { patch: () => ({ cancelReason: why }), note: why });
  await startRefundFlow(d, orderId, `Cancelled by Awaaz Dukaan support: ${why}`, "admin", admin);
  return (await d.db.get<Order>("orders", orderId))!;
}
