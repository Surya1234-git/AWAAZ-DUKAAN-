// Razorpay integration through Payment Links (hosted by Razorpay: no card or UPI data ever touches our pages, so the strict CSP is unchanged).
// Verification rules (checked against Razorpay's docs):
//   * callback:  HMAC-SHA256 (hex) over  payment_link_id|payment_link_reference_id|payment_link_status|razorpay_payment_id  with the API key secret;
//   * webhook:   HMAC-SHA256 (hex) of the RAW request body with the webhook secret, in the X-Razorpay-Signature header.
// A redirect alone never confirms an order: the callback is also checked against Razorpay's API, and the webhook is signature-verified.
import { hmacHex, safeEq } from "./util.ts";
import type { Paise } from "./money.ts";

export type RazorpayConfig = { keyId: string; keySecret: string; webhookSecret?: string; apiBase?: string };
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export function razorpayConfig(env: Record<string, string | undefined> = process.env): RazorpayConfig | null {
  const keyId = env.RAZORPAY_KEY_ID?.trim();
  const keySecret = env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) return null;
  return { keyId, keySecret, webhookSecret: env.RAZORPAY_WEBHOOK_SECRET?.trim() || undefined, apiBase: env.RAZORPAY_API_BASE?.trim() || "https://api.razorpay.com/v1" };
}

export function verifyCallbackSignature(p: { linkId: string; referenceId: string; status: string; paymentId: string; signature: string }, keySecret: string): boolean {
  if (!p.linkId || !p.paymentId || !p.signature) return false;
  return safeEq(hmacHex(keySecret, `${p.linkId}|${p.referenceId}|${p.status}|${p.paymentId}`), p.signature.toLowerCase());
}

export function verifyWebhookSignature(rawBody: string, signature: string | null, webhookSecret: string | undefined): boolean {
  if (!webhookSecret || !signature) return false; // no secret configured: refuse, never accept unsigned webhooks
  return safeEq(hmacHex(webhookSecret, rawBody), signature.trim().toLowerCase());
}

const auth = (c: RazorpayConfig) => "Basic " + Buffer.from(`${c.keyId}:${c.keySecret}`).toString("base64");

async function call<T>(c: RazorpayConfig, f: FetchLike, method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const res = await f(`${c.apiBase}${path}`, {
    method,
    headers: { authorization: auth(c), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* non-JSON error body */
  }
  if (!res.ok) {
    const msg = (data as { error?: { description?: string } } | null)?.error?.description ?? text.slice(0, 200);
    throw new Error(`razorpay ${res.status}: ${msg}`);
  }
  return data as T;
}

/** `reference_id` must be unique per link, so a retry for the same order uses `<orderId>.<attempt>`. */
export const referenceFor = (orderId: string, attempt: number): string => `${orderId}.${attempt}`;
export const orderIdFromReference = (ref: string): string => ref.split(".")[0];

export async function createPaymentLink(
  c: RazorpayConfig,
  f: FetchLike,
  i: { orderId: string; attempt: number; amountPaise: Paise; description: string; customerName: string; customerPhone: string; callbackUrl: string; expireBy: number },
): Promise<{ id: string; shortUrl: string; expireBy: number }> {
  const r = await call<{ id: string; short_url: string; expire_by?: number }>(c, f, "POST", "/payment_links", {
    amount: i.amountPaise,
    currency: "INR",
    accept_partial: false,
    reference_id: referenceFor(i.orderId, i.attempt),
    description: i.description.slice(0, 250),
    customer: { name: i.customerName.slice(0, 50), contact: "+" + i.customerPhone },
    notify: { sms: false, email: false },
    reminder_enable: false,
    callback_url: i.callbackUrl,
    callback_method: "get",
    expire_by: i.expireBy,
    notes: { order_id: i.orderId },
  });
  return { id: r.id, shortUrl: r.short_url, expireBy: r.expire_by ?? i.expireBy };
}

export type PaymentLinkState = { id: string; status: string; referenceId: string; amountPaise: Paise; amountPaidPaise: Paise };
export async function fetchPaymentLink(c: RazorpayConfig, f: FetchLike, linkId: string): Promise<PaymentLinkState> {
  const r = await call<{ id: string; status: string; reference_id: string; amount: number; amount_paid: number }>(c, f, "GET", `/payment_links/${encodeURIComponent(linkId)}`);
  return { id: r.id, status: r.status, referenceId: r.reference_id, amountPaise: r.amount, amountPaidPaise: r.amount_paid };
}

export async function createRefund(c: RazorpayConfig, f: FetchLike, paymentId: string, amountPaise: Paise, notes: Record<string, string>, receipt: string) {
  const r = await call<{ id: string; status: string; amount: number }>(c, f, "POST", `/payments/${encodeURIComponent(paymentId)}/refund`, { amount: amountPaise, notes, receipt });
  return { id: r.id, status: r.status === "processed" ? ("successful" as const) : r.status === "failed" ? ("failed" as const) : ("processing" as const) };
}

/* ------------------------------ webhook payload parsing ------------------------------ */
export type ParsedWebhook =
  | { kind: "paid"; orderId: string; linkId: string; gatewayPaymentId: string; amountPaise: Paise; method?: string }
  | { kind: "refund"; refundId?: string; orderId?: string; gatewayRefundId: string; status: "successful" | "failed" }
  | { kind: "ignored"; event: string };

type Entity<T> = { entity?: T };
type Body = { event?: string; payload?: { payment_link?: Entity<Record<string, unknown>>; payment?: Entity<Record<string, unknown>>; refund?: Entity<Record<string, unknown>> } };

export function parseWebhook(body: unknown): ParsedWebhook {
  const b = (body ?? {}) as Body;
  const event = String(b.event ?? "");
  const link = b.payload?.payment_link?.entity;
  const pay = b.payload?.payment?.entity;
  const rf = b.payload?.refund?.entity;
  if (event === "payment_link.paid" && link && pay) {
    return {
      kind: "paid",
      orderId: orderIdFromReference(String(link.reference_id ?? "")),
      linkId: String(link.id ?? ""),
      gatewayPaymentId: String(pay.id ?? ""),
      amountPaise: Number(pay.amount ?? link.amount_paid ?? 0),
      method: pay.method ? String(pay.method) : undefined,
    };
  }
  if ((event === "refund.processed" || event === "refund.failed") && rf) {
    const notes = (rf.notes ?? {}) as Record<string, string>;
    return { kind: "refund", gatewayRefundId: String(rf.id ?? ""), refundId: notes.refund_id, orderId: notes.order_id, status: event === "refund.processed" ? "successful" : "failed" };
  }
  return { kind: "ignored", event };
}
