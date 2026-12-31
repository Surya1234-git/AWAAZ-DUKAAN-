import { appendAudit } from "./audit.ts";
import { openAddress } from "./address.ts";
import { courier, normalizeStatus, orderStatusFor, type RawEvent } from "./couriers.ts";
import { mutate } from "./db.ts";
import { processUpload, scan } from "./files.ts";
import { notify, OPS } from "./notify.ts";
import { annotate, artisanOwns, links, transition, type Deps } from "./orderCore.ts";
import { canTransition, DELIVERY_RANK } from "./states.ts";
import type { ActorRef, NormalizedEvent, Order, OrderStatus, SellerSettings, Shipment, ShipmentStatus, TrackingEvent } from "./types.ts";
import { clean, CommerceError, detId, fail, nowIso, rid } from "./util.ts";

const shipmentIdFor = (orderId: string) => detId("SHP", orderId);
export const getShipment = (d: Deps, orderId: string) => d.db.get<Shipment>("shipments", shipmentIdFor(orderId));

async function loadOwned(d: Deps, artisanId: string, orderId: string): Promise<Order> {
  const o = await d.db.get<Order>("orders", orderId);
  if (!o) throw new CommerceError("not_found", 404);
  artisanOwns(o, artisanId);
  return o;
}

/** Courier options and prices for this order, from the provider's API. Needs the artisan's pickup address. */
export async function quoteShipping(d: Deps, artisanId: string, orderId: string, providerId = "shiprocket") {
  const o = await loadOwned(d, artisanId, orderId);
  const p = courier(providerId);
  if (!p?.quote) fail("provider_unavailable", 503, "That courier service is not configured on this server. Use manual tracking instead.");
  const pickup = (await d.db.get<SellerSettings>("seller_settings", artisanId))?.pickup;
  if (!pickup) fail("pickup_address_required", 409, "Add your pickup address in Order settings first.");
  const dest = openAddress(o);
  if (!dest) fail("address_unavailable", 500);
  const quotes = await p!.quote!({ pickupPin: pickup!.pin, deliveryPin: dest!.pin, weightKg: 0.5 * o.items[0].quantity, cod: o.paymentMethod === "cod" });
  return quotes;
}

async function createShipmentAndMove(d: Deps, o: Order, actor: ActorRef, s: Shipment, handedOver: boolean): Promise<Shipment> {
  const ok = await d.db.insertIfAbsent("shipments", s);
  if (!ok) fail("shipment_exists", 409, "A shipment is already booked for this order.");
  await mutate<Order>(d.db, "orders", o.id, (cur) => ({ next: { ...cur, shipmentId: s.id, updatedAt: nowIso() } }));
  await appendAudit(d.db, o.id, actor, "shipment.booked", { provider: s.provider, awb: s.awb, courier: s.courierName }).catch(() => {});
  if (o.status === "ready_for_pickup") await transition(d, o.id, "pickup_scheduled", actor, { note: `${s.courierName} · AWB ${s.awb}` });
  if (handedOver) await transition(d, o.id, "shipped", actor, { note: "Handed over to the courier" });
  return s;
}

const blankShipment = (o: Order, artisanId: string, p: Partial<Shipment> & Pick<Shipment, "mode" | "provider" | "courierName" | "awb">): Shipment => ({
  id: shipmentIdFor(o.id), version: 1, createdAt: nowIso(), updatedAt: nowIso(), orderId: o.id, artisanId, status: "booked", packagePhotoIds: [], ...p,
});

/** Real booking through a courier API. Nothing is stored unless the provider returns a shipment and an AWB. */
export async function bookApiShipment(d: Deps, actor: ActorRef, orderId: string, providerId: string, courierId: string): Promise<Shipment> {
  const o = await d.db.get<Order>("orders", orderId);
  if (!o) throw new CommerceError("not_found", 404);
  if (actor.role === "artisan") artisanOwns(o, actor.id ?? "");
  if (o.status !== "ready_for_pickup") fail("not_ready", 409, "Mark the order ready for pickup first.");
  const p = courier(providerId);
  if (!p?.book) fail("provider_unavailable", 503, "That courier service is not configured on this server.");
  const pickup = (await d.db.get<SellerSettings>("seller_settings", o.artisanId))?.pickup;
  const delivery = openAddress(o);
  if (!pickup || !delivery) fail("pickup_address_required", 409, "A pickup address is required.");
  let booked;
  try {
    booked = await p!.book!({ order: o, pickup: pickup!, delivery: delivery!, courierId, weightKg: 0.5 * o.items[0].quantity });
  } catch (e) {
    throw new CommerceError("courier_booking_failed", 502, "The courier could not book this shipment: " + (e as Error).message.slice(0, 160));
  }
  const s = blankShipment(o, o.artisanId, { mode: "api", provider: providerId, courierName: booked.courierName, awb: booked.awb, trackingUrl: booked.trackingUrl, providerOrderId: booked.providerOrderId, providerShipmentId: booked.providerShipmentId, pickupScheduledAt: booked.pickupScheduledAt, expectedDelivery: booked.expectedDelivery });
  return createShipmentAndMove(d, o, actor, s, false);
}

export type ManualBooking = { courierName: string; awb: string; trackingUrl?: string; expectedDelivery?: string; handedOver?: boolean };

/** Seller-reported tracking. Clearly labelled to the buyer as seller-reported, never as courier-verified. */
export async function bookManualShipment(d: Deps, actor: ActorRef, orderId: string, input: ManualBooking): Promise<Shipment> {
  const o = await d.db.get<Order>("orders", orderId);
  if (!o) throw new CommerceError("not_found", 404);
  if (actor.role === "artisan") artisanOwns(o, actor.id ?? "");
  if (o.status !== "ready_for_pickup") fail("not_ready", 409, "Mark the order ready for pickup first.");
  const courierName = clean(input.courierName, 60);
  const awb = clean(input.awb, 40);
  if (courierName.length < 2) fail("courier_required", 400, "Enter the courier's name.");
  if (!/^[A-Za-z0-9-]{5,40}$/.test(awb)) fail("invalid_awb", 400, "Enter the tracking / AWB number exactly as the courier gave it.");
  let trackingUrl: string | undefined;
  if (input.trackingUrl) {
    try {
      const u = new URL(input.trackingUrl);
      if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error();
      trackingUrl = u.toString().slice(0, 300);
    } catch {
      fail("invalid_url", 400, "The tracking link is not a valid web address.");
    }
  }
  const exp = input.expectedDelivery && /^\d{4}-\d{2}-\d{2}$/.test(input.expectedDelivery) ? new Date(`${input.expectedDelivery}T23:59:59+05:30`).toISOString() : undefined;
  const s = blankShipment(o, o.artisanId, { mode: "manual", provider: "manual", courierName, awb, trackingUrl, expectedDelivery: exp, status: input.handedOver ? "picked_up" : "booked" });
  const out = await createShipmentAndMove(d, o, actor, s, Boolean(input.handedOver));
  if (input.handedOver) await addEvent(d, out, { status: "Handed over to courier (reported by seller)", at: nowIso() }, "manual");
  return out;
}

export async function addPackagePhoto(d: Deps, artisanId: string, orderId: string, bytes: Uint8Array): Promise<string> {
  const o = await loadOwned(d, artisanId, orderId);
  const sid = shipmentIdFor(o.id);
  const s = await d.db.get<Shipment>("shipments", sid);
  if (!s) fail("book_first", 409, "Book the shipment first, then add package photos.");
  if (s!.packagePhotoIds.length >= 6) fail("too_many_photos", 409, "At most 6 package photos.");
  const proc = await processUpload(bytes, { imagesOnly: true });
  await scan(proc.bytes);
  const id = rid("PKG", 6);
  await d.db.putBlob("pkg", id, proc.bytes, proc.mime);
  await mutate<Shipment>(d.db, "shipments", sid, (cur) => ({ next: { ...cur, packagePhotoIds: [...cur.packagePhotoIds, id], updatedAt: nowIso() } }));
  await appendAudit(d.db, o.id, { role: "artisan", id: artisanId }, "package.photo", { photoId: id }).catch(() => {});
  return id;
}

/* ------------------------------ tracking ------------------------------ */
async function addEvent(d: Deps, s: Shipment, raw: RawEvent, source: TrackingEvent["source"]): Promise<TrackingEvent | null> {
  const event = normalizeStatus(raw.status);
  const e: TrackingEvent = {
    id: detId("EVT", s.id, event, raw.status, raw.at, raw.location ?? ""), version: 1, createdAt: nowIso(), orderId: s.orderId, shipmentId: s.id,
    event, rawStatus: raw.status.slice(0, 120), location: raw.location?.slice(0, 120), description: raw.description?.slice(0, 200), occurredAt: raw.at, source,
  };
  return (await d.db.insertIfAbsent("tracking_events", e)) ? e : null; // null = already seen
}

const SHIPMENT_STATUS: Partial<Record<NormalizedEvent, ShipmentStatus>> = { picked_up: "picked_up", in_transit: "in_transit", reached_hub: "in_transit", out_for_delivery: "out_for_delivery", delivered: "delivered", delivery_failed: "failed", rto: "failed", lost: "failed", damaged: "failed" };

/** Applies courier events in time order. Duplicates are ignored; an old event never moves an order backwards. */
export async function ingestEvents(d: Deps, shipment: Shipment, raws: RawEvent[], source: TrackingEvent["source"], etd?: string): Promise<number> {
  const sorted = [...raws].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  let fresh = 0;
  const actor: ActorRef = { role: "courier", name: shipment.courierName };
  for (const raw of sorted) {
    const e = await addEvent(d, shipment, raw, source);
    if (!e) continue;
    fresh++;
    const target = orderStatusFor(e.event);
    const order = (await d.db.get<Order>("orders", shipment.orderId))!;
    if (e.event === "delayed" || e.event === "pickup_exception" || e.event === "rto" || e.event === "lost" || e.event === "damaged") {
      await notify(d.db, { to: { type: "buyer", id: order.buyerId }, event: "shipment_" + e.event, orderId: order.id, link: links.buyer(order.id), onceKey: e.id, title: { en: "Shipment update: " + e.rawStatus, hi: "शिपमेंट अपडेट: " + e.rawStatus }, body: { en: "The courier reported an issue with your parcel. We are keeping an eye on it. You can raise a complaint from the order page.", hi: "कूरियर ने पार्सल में दिक़्क़त बताई है। हम नज़र रख रहे हैं। ऑर्डर पेज से शिकायत दर्ज कर सकते हैं।" } });
      await notify(d.db, { to: OPS, event: "shipment_delayed", orderId: order.id, link: links.admin(order.id), onceKey: e.id, title: { en: "Shipment " + e.event.replace("_", " "), hi: "शिपमेंट में दिक़्क़त" }, body: { en: `Order ${order.id}: ${e.rawStatus}`, hi: `ऑर्डर ${order.id}: ${e.rawStatus}` } });
    }
    if (target) await advance(d, order, target, actor, e, shipment);
    const ss = SHIPMENT_STATUS[e.event];
    await mutate<Shipment>(d.db, "shipments", shipment.id, (cur) => ({ next: { ...cur, status: ss && !(cur.status === "delivered") ? ss : cur.status, lastEventAt: raw.at > (cur.lastEventAt ?? "") ? raw.at : cur.lastEventAt, expectedDelivery: etd ?? cur.expectedDelivery, updatedAt: nowIso() } }));
  }
  return fresh;
}

async function advance(d: Deps, order: Order, target: OrderStatus, actor: ActorRef, e: TrackingEvent, s: Shipment): Promise<void> {
  const cur = order.status;
  const rank = (x: OrderStatus) => DELIVERY_RANK[x] ?? 0;
  if (target !== "delivery_failed" && rank(cur) >= rank(target) && cur !== "delivery_failed") return; // stale or repeated
  try {
    // A courier can report movement while the order still says "pickup scheduled": step through "shipped" first.
    if ((cur === "pickup_scheduled" || cur === "ready_for_pickup") && target !== "shipped") await transition(d, order.id, "shipped", actor, { note: "Courier picked up the parcel", silent: true });
    if (!canTransition((await d.db.get<Order>("orders", order.id))!.status, target, "courier")) return;
    await transition(d, order.id, target, actor, {
      note: `${e.rawStatus}${e.location ? " · " + e.location : ""}`,
      patch: target === "delivered" ? () => ({ deliveredAt: e.occurredAt, deliveryEvidence: { source: "courier" as const, ref: `${s.courierName} AWB ${s.awb}: ${e.rawStatus}`, at: e.occurredAt } }) : undefined,
    });
  } catch (err) {
    if (!(err instanceof CommerceError && (err.code === "illegal_transition" || err.code === "conflict"))) throw err;
  }
}

export async function handleCourierWebhook(d: Deps, providerId: string, rawBody: string, headers: Headers): Promise<{ status: number; outcome: string }> {
  const p = courier(providerId);
  if (!p?.verifyWebhook || !p.parseWebhook) return { status: 404, outcome: "unknown_provider" };
  if (!p.verifyWebhook(headers)) return { status: 401, outcome: "unauthorized" };
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return { status: 400, outcome: "bad_json" };
  }
  const parsed = p.parseWebhook(body);
  if (!parsed) return { status: 200, outcome: "ignored" };
  const [s] = await d.db.list<Shipment>("shipments", { awb: parsed.awb }, { limit: 1 });
  if (!s || s.provider !== providerId) return { status: 200, outcome: "unknown_awb" };
  const n = await ingestEvents(d, s, parsed.events, "courier_webhook", parsed.etd);
  return { status: 200, outcome: n ? `applied_${n}` : "duplicate" };
}

/** Pull the latest events from the courier on demand (for when webhooks are not set up). */
export async function refreshTracking(d: Deps, orderId: string): Promise<number> {
  const s = await getShipment(d, orderId);
  if (!s || s.mode !== "api") return 0;
  const p = courier(s.provider);
  if (!p?.track) return 0;
  const t = await p.track(s.awb);
  return ingestEvents(d, s, t.events, "courier_api", t.etd);
}

/** Seller-reported progress in manual mode. A seller can never declare "delivered": that needs the courier, the buyer, or an admin. */
export async function manualUpdate(d: Deps, artisanId: string, orderId: string, step: "in_transit" | "out_for_delivery", note?: string): Promise<void> {
  const o = await loadOwned(d, artisanId, orderId);
  const s = await getShipment(d, orderId);
  if (!s || s.mode !== "manual") fail("not_manual", 409);
  if (!["shipped", "in_transit", "out_for_delivery"].includes(o.status)) fail("not_applicable", 409, "Mark the order as shipped first.");
  await addEvent(d, s!, { status: step === "in_transit" ? "In transit (reported by seller)" : "Out for delivery (reported by seller)", description: clean(note, 150), at: nowIso() }, "manual");
  await transition(d, orderId, step, { role: "artisan", id: artisanId }, { note: "Reported by the seller" });
}

export async function markShippedManual(d: Deps, artisanId: string, orderId: string): Promise<Order> {
  const o = await loadOwned(d, artisanId, orderId);
  const s = await getShipment(d, orderId);
  if (!s || o.status !== "pickup_scheduled") fail("not_applicable", 409, "Book the shipment first.");
  await addEvent(d, s!, { status: "Handed over to courier (reported by seller)", at: nowIso() }, "manual");
  await mutate<Shipment>(d.db, "shipments", s!.id, (c) => ({ next: { ...c, status: "picked_up", updatedAt: nowIso() } }));
  return transition(d, orderId, "shipped", { role: "artisan", id: artisanId }, { note: "Handed over to the courier" });
}

/** Admin records a delivery or a loss after checking the courier's own records. */
export async function adminCourierOutcome(d: Deps, admin: ActorRef, orderId: string, outcome: "delivered" | "lost", note: string): Promise<Order> {
  const n = clean(note, 300);
  if (n.length < 5) fail("note_required", 400, "Describe what you checked (for example the courier's tracking page).");
  const s = await getShipment(d, orderId);
  if (s) await addEvent(d, s, { status: outcome === "delivered" ? "Delivered (recorded by Awaaz Dukaan support)" : "Lost (recorded by Awaaz Dukaan support)", description: n, at: nowIso() }, "manual");
  if (outcome === "delivered") return transition(d, orderId, "delivered", admin, { note: n, patch: () => ({ deliveredAt: nowIso(), deliveryEvidence: { source: "admin" as const, ref: n.slice(0, 120), at: nowIso() } }) });
  return transition(d, orderId, "delivery_failed", admin, { note: n });
}

export async function trackingEvents(d: Deps, orderId: string): Promise<TrackingEvent[]> {
  return (await d.db.list<TrackingEvent>("tracking_events", { orderId }, { oldestFirst: true, limit: 500 })).sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt));
}

