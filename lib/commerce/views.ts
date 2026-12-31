// Read models for the pages: what a buyer / artisan / admin sees of an order, with computed flags.
import { artisanView, buyerView, adminView } from "./orders.ts";
import { trackingEvents } from "./shipping.ts";
import { refundable } from "./refunds.ts";
import { policyStatements } from "./policy.ts";
import type { Deps } from "./orderCore.ts";
import { allowedNext } from "./states.ts";
import type { Complaint, Order, Shipment, TrackingEvent } from "./types.ts";
import { OPEN_STATUSES } from "./complaints.ts";

const trackView = (events: TrackingEvent[], s: Shipment | null) => ({
  verified: s?.mode === "api",
  source: s ? (s.mode === "api" ? `Reported by ${s.courierName}` : "Entered by the seller. Not verified by the courier") : null,
  events: events.map((e) => ({ id: e.id, event: e.event, status: e.rawStatus, location: e.location, at: e.occurredAt, source: e.source })),
});

const shipmentPublic = (s: Shipment | null) =>
  s && { courierName: s.courierName, awb: s.awb, mode: s.mode, status: s.status, trackingUrl: s.trackingUrl, expectedDelivery: s.expectedDelivery, pickupScheduledAt: s.pickupScheduledAt, packagePhotoIds: s.packagePhotoIds, lastEventAt: s.lastEventAt };

export async function buyerDetail(d: Deps, o: Order) {
  const v = await buyerView(d, o);
  let upi: { link: string; upiId: string; payee: string; amountPaise: number } | null = null;
  if (o.paymentMethod === "upi_direct" && o.status === "pending_payment") {
    const a = await d.dir.getArtisan(o.artisanId);
    if (a?.upiId) {
      const e = encodeURIComponent;
      upi = { upiId: a.upiId, payee: a.name, amountPaise: o.amounts.total, link: `upi://pay?pa=${e(a.upiId)}&pn=${e(a.name.slice(0, 60))}&am=${(o.amounts.total / 100).toFixed(2)}&cu=INR&tn=${e("Order " + o.id)}` };
    }
  }
  const [events, room, complaints] = await Promise.all([trackingEvents(d, o.id), refundable(d, o.id), d.db.list<Complaint>("complaints", { orderId: o.id })]);
  const canCancel = ["pending_payment", "payment_confirmed", "awaiting_acceptance"].includes(o.status) ? "immediate" : ["accepted", "preparing", "ready_for_pickup", "pickup_scheduled"].includes(o.status) ? "request" : null;
  return {
    ...v,
    shipment: shipmentPublic(v.shipment),
    tracking: trackView(events, v.shipment),
    upi,
    canCancel,
    canConfirmReceipt: ["shipped", "in_transit", "out_for_delivery", "delivered", "delivery_failed"].includes(o.status),
    canComplain: !["pending_payment"].includes(o.status),
    refundableAmountPaise: room,
    complaints: complaints.map((c) => ({ id: c.id, category: c.category, status: c.status, summary: c.summary, createdAt: c.createdAt, open: OPEN_STATUSES.includes(c.status) })),
    policy: policyStatements(o.policy, { gateway: o.paymentMethod === "razorpay" }),
  };
}

export async function artisanDetail(d: Deps, o: Order) {
  const v = await artisanView(d, o);
  const events = await trackingEvents(d, o.id);
  const complaints = (await d.db.list<Complaint>("complaints", { orderId: o.id })).filter((c) => c.artisanId === o.artisanId);
  return {
    ...v,
    shipment: shipmentPublic(v.shipment),
    tracking: trackView(events, v.shipment),
    next: allowedNext(o.status, "artisan"),
    complaints: complaints.map((c) => ({ id: c.id, category: c.category, status: c.status, summary: c.summary, createdAt: c.createdAt })),
  };
}

export async function adminDetail(d: Deps, o: Order) {
  const v = await adminView(d, o);
  const events = await trackingEvents(d, o.id);
  const complaints = await d.db.list<Complaint>("complaints", { orderId: o.id });
  const settlement = await d.db.get("settlements", o.id);
  return { ...v, tracking: trackView(events, v.shipment), complaints, settlement, refundableAmountPaise: await refundable(d, o.id) };
}

/** One compact line per order for list pages. No address, no phone. */
export async function orderRow(d: Deps, o: Order) {
  const s = o.shipmentId ? await d.db.get<Shipment>("shipments", o.shipmentId) : null;
  return {
    id: o.id, status: o.status, paymentStatus: o.paymentStatus, paymentMethod: o.paymentMethod, createdAt: o.createdAt, updatedAt: o.updatedAt,
    title_hi: o.items[0].title_hi, title_en: o.items[0].title_en, quantity: o.items[0].quantity, totalPaise: o.amounts.total, artisanId: o.artisanId,
    dispatchBy: o.dispatchBy, acceptBy: o.acceptBy, delayed: o.delayed, openComplaints: o.openComplaints, hasImage: o.snapshotImage, productId: o.items[0].productId,
    expectedDelivery: s?.expectedDelivery, awb: s?.awb, courierName: s?.courierName,
  };
}

