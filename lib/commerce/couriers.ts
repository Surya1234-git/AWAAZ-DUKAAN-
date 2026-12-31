// Courier abstraction. Awaaz Dukaan does not run a courier: it books through a provider (Shiprocket here) or tracks manually.
// Provider status text is normalized by wording, not by numeric ids, so an unfamiliar status becomes "unknown" (logged, never guessed).
import type { Paise } from "./money.ts";
import type { NormalizedEvent, Order, OrderStatus, Address } from "./types.ts";
import { safeEq } from "./util.ts";
import type { FetchLike } from "./razorpay.ts";

export type RawEvent = { status: string; description?: string; location?: string; at: string };
export type CourierQuote = { courierId: string; courierName: string; ratePaise: Paise; etd?: string };
export type BookingInput = {
  order: Order;
  pickup: Address;
  pickupLocation?: string;
  delivery: Address;
  courierId: string;
  weightKg: number;
};
export type Booked = { providerOrderId: string; providerShipmentId: string; awb: string; courierName: string; trackingUrl?: string; pickupScheduledAt?: string; expectedDelivery?: string };

export interface CourierProvider {
  id: string;
  label: string;
  configured(): boolean;
  quote?(i: { pickupPin: string; deliveryPin: string; weightKg: number; cod: boolean }): Promise<CourierQuote[]>;
  book?(i: BookingInput): Promise<Booked>;
  track?(awb: string): Promise<{ events: RawEvent[]; etd?: string }>;
  verifyWebhook?(headers: Headers): boolean;
  parseWebhook?(body: unknown): { awb: string; events: RawEvent[]; etd?: string } | null;
}

export function normalizeStatus(raw: string): NormalizedEvent {
  const s = raw.toUpperCase().replace(/[_-]+/g, " ");
  if (/\bRTO\b|RETURN(ED)? TO (ORIGIN|SELLER)|RETURN INITIATED/.test(s)) return "rto";
  if (/UNDELIVERED|DELIVERY FAILED|NOT DELIVERED|\bNDR\b|DELIVERY ATTEMPT(ED)? FAILED/.test(s)) return "delivery_failed";
  if (/OUT FOR DELIVERY/.test(s)) return "out_for_delivery";
  if (/\bDELIVERED\b/.test(s)) return "delivered";
  if (/\bLOST\b|MISSING/.test(s)) return "lost";
  if (/DAMAGED|DESTROYED/.test(s)) return "damaged";
  if (/DELAYED/.test(s)) return "delayed";
  if (/PICKUP (EXCEPTION|ERROR|RESCHEDULED|FAILED)/.test(s)) return "pickup_exception";
  if (/REACHED.*(HUB|DESTINATION)|ARRIVED.*HUB/.test(s)) return "reached_hub";
  if (/PICKED UP|\bSHIPPED\b|PICKUP DONE/.test(s)) return "picked_up";
  if (/IN TRANSIT|DISPATCHED|IN TRANSIT/.test(s)) return "in_transit";
  return "unknown";
}

/** The order status a courier event should lead to (null = no status change). */
export const orderStatusFor = (e: NormalizedEvent): OrderStatus | null =>
  ({ picked_up: "shipped", in_transit: "in_transit", reached_hub: "in_transit", out_for_delivery: "out_for_delivery", delivered: "delivered",
     delivery_failed: "delivery_failed", rto: "delivery_failed", lost: "delivery_failed", damaged: "delivery_failed" } as Partial<Record<NormalizedEvent, OrderStatus>>)[e] ?? null;

/** Courier dates without a timezone are treated as India time. */
export function parseCourierDate(s: unknown, fallback: string): string {
  if (typeof s !== "string" || !s.trim()) return fallback;
  const t = s.trim();
  const withTz = /[zZ]|[+-]\d{2}:?\d{2}$/.test(t) ? t : t.replace(" ", "T") + "+05:30";
  const ms = Date.parse(withTz);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : fallback;
}

/* ------------------------------ Shiprocket ------------------------------ */
// Written from Shiprocket's public API documentation (auth/login, courier/serviceability, orders/create/adhoc, courier/assign/awb,
// courier/generate/pickup, courier/track/awb). NOT exercised against a live account in this build: see docs/COMMERCE.md.
type SrCfg = { email: string; password: string; base: string; webhookToken?: string; pickupLocation: string; fallbackEmail: string };
const srCfg = (env: Record<string, string | undefined> = process.env): SrCfg | null =>
  env.SHIPROCKET_EMAIL && env.SHIPROCKET_PASSWORD
    ? { email: env.SHIPROCKET_EMAIL, password: env.SHIPROCKET_PASSWORD, base: env.SHIPROCKET_API_BASE || "https://apiv2.shiprocket.in/v1/external", webhookToken: env.SHIPROCKET_WEBHOOK_TOKEN || undefined, pickupLocation: env.SHIPROCKET_PICKUP_LOCATION || "Primary", fallbackEmail: env.SHIPROCKET_FALLBACK_EMAIL || "orders@example.invalid" }
    : null;

export function shiprocket(f: FetchLike = (u, i) => fetch(u, i), env: Record<string, string | undefined> = process.env): CourierProvider {
  const cfg = srCfg(env);
  let token: { v: string; exp: number } | null = null;
  const login = async (): Promise<string> => {
    if (token && token.exp > Date.now()) return token.v;
    const res = await f(`${cfg!.base}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: cfg!.email, password: cfg!.password }), signal: AbortSignal.timeout(15_000) });
    const j = (await res.json().catch(() => ({}))) as { token?: string; message?: string };
    if (!res.ok || !j.token) throw new Error(`shiprocket login failed: ${j.message ?? res.status}`);
    token = { v: j.token, exp: Date.now() + 9 * 24 * 3600_000 }; // tokens last 10 days
    return j.token;
  };
  const api = async <T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> => {
    const res = await f(`${cfg!.base}${path}`, { method, headers: { "content-type": "application/json", authorization: `Bearer ${await login()}` }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
    const j = (await res.json().catch(() => ({}))) as T & { message?: string };
    if (!res.ok) throw new Error(`shiprocket ${res.status}: ${(j as { message?: string }).message ?? "request failed"}`);
    return j;
  };
  const rows = (x: unknown): RawEvent[] =>
    (Array.isArray(x) ? x : []).map((a: Record<string, unknown>) => ({
      status: String(a.status ?? a["sr-status-label"] ?? a.activity ?? ""),
      description: a.activity ? String(a.activity) : undefined,
      location: a.location ? String(a.location) : undefined,
      at: parseCourierDate(a.date, new Date().toISOString()),
    })).filter((e) => e.status);

  return {
    id: "shiprocket",
    label: "Shiprocket",
    configured: () => Boolean(cfg),
    async quote(i) {
      const q = new URLSearchParams({ pickup_postcode: i.pickupPin, delivery_postcode: i.deliveryPin, weight: String(i.weightKg), cod: i.cod ? "1" : "0" });
      const r = await api<{ data?: { available_courier_companies?: { courier_company_id: number; courier_name: string; rate: number; etd?: string }[] } }>("GET", `/courier/serviceability/?${q}`);
      return (r.data?.available_courier_companies ?? []).map((c) => ({ courierId: String(c.courier_company_id), courierName: c.courier_name, ratePaise: Math.round(Number(c.rate) * 100), etd: c.etd }));
    },
    async book(i) {
      const o = i.order;
      const item = o.items[0];
      const [first, ...rest] = i.delivery.fullName.split(" ");
      const created = await api<{ order_id?: number; shipment_id?: number }>("POST", "/orders/create/adhoc", {
        order_id: o.id,
        order_date: new Date().toISOString().slice(0, 16).replace("T", " "),
        pickup_location: i.pickupLocation || cfg!.pickupLocation,
        billing_customer_name: first, billing_last_name: rest.join(" "),
        billing_address: `${i.delivery.house}, ${i.delivery.street}`, billing_city: i.delivery.city, billing_pincode: i.delivery.pin,
        billing_state: i.delivery.state, billing_country: "India", billing_email: cfg!.fallbackEmail, billing_phone: i.delivery.phone.slice(-10),
        shipping_is_billing: true,
        order_items: [{ name: item.title_en.slice(0, 100), sku: item.productId, units: item.quantity, selling_price: item.unitPricePaise / 100 }],
        payment_method: o.paymentMethod === "cod" ? "COD" : "Prepaid",
        sub_total: o.amounts.total / 100,
        length: Number(env.SHIPPING_PKG_L_CM) || 20, breadth: Number(env.SHIPPING_PKG_B_CM) || 15, height: Number(env.SHIPPING_PKG_H_CM) || 10, weight: i.weightKg,
      });
      if (!created.shipment_id) throw new Error("shiprocket did not return a shipment id");
      const awbRes = await api<{ response?: { data?: { awb_code?: string; courier_name?: string } } }>("POST", "/courier/assign/awb", { shipment_id: created.shipment_id, courier_id: i.courierId });
      const awb = awbRes.response?.data?.awb_code;
      if (!awb) throw new Error("shiprocket did not assign an AWB (the courier may be unavailable for this route)");
      let pickupAt: string | undefined;
      try {
        const p = await api<{ response?: { pickup_scheduled_date?: string } }>("POST", "/courier/generate/pickup", { shipment_id: [created.shipment_id] });
        pickupAt = p.response?.pickup_scheduled_date ? parseCourierDate(p.response.pickup_scheduled_date, "") || undefined : undefined;
      } catch (e) {
        console.warn("[shiprocket] pickup request failed (AWB exists):", (e as Error).message);
      }
      return { providerOrderId: String(created.order_id ?? ""), providerShipmentId: String(created.shipment_id), awb, courierName: awbRes.response?.data?.courier_name ?? "Courier", trackingUrl: `https://shiprocket.co/tracking/${awb}`, pickupScheduledAt: pickupAt };
    },
    async track(awb) {
      const r = await api<{ tracking_data?: { shipment_track_activities?: unknown; etd?: string } }>("GET", `/courier/track/awb/${encodeURIComponent(awb)}`);
      return { events: rows(r.tracking_data?.shipment_track_activities), etd: r.tracking_data?.etd ? parseCourierDate(r.tracking_data.etd, "") || undefined : undefined };
    },
    verifyWebhook(h) {
      // Shiprocket authenticates webhooks only with a static token header (x-api-key). We require it to be configured.
      const t = cfg?.webhookToken;
      const got = h.get("x-api-key");
      return Boolean(t && got && safeEq(t, got));
    },
    parseWebhook(body) {
      const b = (body ?? {}) as { awb?: unknown; current_status?: unknown; current_timestamp?: unknown; scans?: unknown; etd?: unknown };
      if (!b.awb) return null;
      const events = rows(b.scans);
      if (b.current_status) events.push({ status: String(b.current_status), at: parseCourierDate(b.current_timestamp, new Date().toISOString()) });
      return { awb: String(b.awb), events, etd: b.etd ? parseCourierDate(b.etd, "") || undefined : undefined };
    },
  };
}

export const manualProvider: CourierProvider = { id: "manual", label: "Manual tracking (seller-reported)", configured: () => true };

let override: Record<string, CourierProvider> = {};
export const setCourierOverrides = (o: Record<string, CourierProvider>): void => {
  override = o;
};
export function courier(id: string): CourierProvider | null {
  if (override[id]) return override[id];
  if (id === "manual") return manualProvider;
  if (id === "shiprocket") {
    const p = shiprocket();
    return p.configured() ? p : null;
  }
  return null;
}
export const availableCouriers = (): { id: string; label: string; api: boolean }[] =>
  [manualProvider, shiprocket()].filter((p) => p.configured() || p.id === "manual").map((p) => ({ id: p.id, label: p.label, api: p.id !== "manual" }));
