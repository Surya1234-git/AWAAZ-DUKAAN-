import type { Deps } from "./orderCore.ts";
import { createPaymentLink, createRefund, razorpayConfig, type FetchLike } from "./razorpay.ts";
import type { Order, Payment, PaymentMethod } from "./types.ts";
import type { ArtisanInfo } from "./ports.ts";
import { formatInr } from "./money.ts";

export type MethodInfo = { method: PaymentMethod; label: { en: string; hi: string }; note: { en: string; hi: string }; protected: boolean };

export type Charge = { gatewayRef: string; paymentUrl: string; expiresAt: string };
export interface GatewayProvider {
  configured(): boolean;
  createCharge(o: Order, payment: Payment, buyer: { name: string; phone: string }, baseUrl: string, windowMinutes: number): Promise<Charge>;
  refund(payment: Payment, amountPaise: number, notes: Record<string, string>, receipt: string): Promise<{ id: string; status: "successful" | "processing" | "failed" }>;
}

let fetchImpl: FetchLike = (u, i) => fetch(u, i);
let override: GatewayProvider | null | undefined;
/** For tests: replace the network layer or the whole gateway. */
export const setGatewayOverrides = (o: { fetch?: FetchLike; provider?: GatewayProvider | null }): void => {
  if (o.fetch) fetchImpl = o.fetch;
  if ("provider" in o) override = o.provider;
};

export function gateway(): GatewayProvider | null {
  if (override !== undefined) return override;
  const cfg = razorpayConfig();
  if (!cfg) return null;
  return {
    configured: () => true,
    async createCharge(o, payment, buyer, baseUrl, windowMinutes) {
      const expireBy = Math.floor(Date.now() / 1000) + Math.max(20, windowMinutes) * 60; // Razorpay needs at least ~15 minutes
      const r = await createPaymentLink(cfg, fetchImpl, {
        orderId: o.id, attempt: payment.attempt, amountPaise: payment.amountPaise,
        description: `${o.items[0]?.title_en ?? "Order"} · ${o.id}`,
        customerName: buyer.name, customerPhone: buyer.phone,
        callbackUrl: `${baseUrl}/api/payments/razorpay/callback`, expireBy,
      });
      return { gatewayRef: r.id, paymentUrl: r.shortUrl, expiresAt: new Date(r.expireBy * 1000).toISOString() };
    },
    refund: (payment, amount, notes, receipt) => createRefund(cfg, fetchImpl, payment.gatewayPaymentId!, amount, notes, receipt),
  };
}

export const gatewayConfigured = (): boolean => Boolean(gateway()?.configured());

/** Which payment methods this order can use, decided on the server. */
export function availableMethods(d: Deps, artisan: ArtisanInfo, totalPaise: number): MethodInfo[] {
  const out: MethodInfo[] = [];
  if (gatewayConfigured()) {
    out.push({
      method: "razorpay",
      label: { en: "Pay online (UPI, cards, netbanking)", hi: "ऑनलाइन भुगतान (UPI, कार्ड, नेटबैंकिंग)" },
      note: { en: "Secure payment page by Razorpay. We confirm it on our server before your order is placed.", hi: "Razorpay का सुरक्षित पेज। ऑर्डर लगने से पहले हमारा सर्वर भुगतान जाँचता है।" },
      protected: true,
    });
  }
  if (artisan.upiId) {
    out.push({
      method: "upi_direct",
      label: { en: "Pay the artisan directly by UPI", hi: "कारीगर को सीधे UPI से दें" },
      note: { en: `The money goes straight to ${artisan.name}. We cannot verify or refund it ourselves; the artisan confirms receipt.`, hi: `पैसा सीधे ${artisan.name} को जाता है। हम इसे ख़ुद जाँच या वापस नहीं कर सकते; कारीगर प्राप्ति की पुष्टि करता है।` },
      protected: false,
    });
  }
  if (d.policy.codEnabled && totalPaise <= d.policy.codMaxPaise) {
    out.push({
      method: "cod",
      label: { en: "Cash on delivery", hi: "डिलीवरी पर नकद" },
      note: { en: `Pay ${formatInr(totalPaise)} in cash to the courier. Available for orders up to ${formatInr(d.policy.codMaxPaise)}.`, hi: `कूरियर को ${formatInr(totalPaise)} नकद दें। ${formatInr(d.policy.codMaxPaise)} तक के ऑर्डर पर उपलब्ध।` },
      protected: false,
    });
  }
  return out;
}
