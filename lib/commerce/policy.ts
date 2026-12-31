// Configurable marketplace policy. Everything the buyer sees before paying is generated from this object,
// so the text can never promise something the code does not enforce.
import type { Paise } from "./money.ts";
import type { PolicySnapshot } from "./types.ts";

export type Policy = PolicySnapshot & {
  maxDispatchDays: number;
  defaultDispatchDays: number;
  appealWindowDays: number;
  maxQtyPerOrder: number;
  maxOpenComplaintsPerOrder: number;
  platformFeeBps: number;
  taxBps: number;
  shippingFlatPaise: Paise;
  freeShippingAbovePaise: Paise | null;
  codEnabled: boolean;
  codMaxPaise: Paise;
};

const num = (v: string | undefined, d: number, min = 0, max = Number.MAX_SAFE_INTEGER): number => {
  const n = Number(v);
  return v !== undefined && v !== "" && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : d;
};

export function getPolicy(env: Record<string, string | undefined> = process.env): Policy {
  return {
    version: "2026-12-v1",
    acceptWithinHours: num(env.POLICY_ACCEPT_HOURS, 48, 1, 336),
    paymentWindowMinutes: num(env.POLICY_PAYMENT_WINDOW_MIN, 60, 20, 1440),
    disputeWindowDays: num(env.POLICY_DISPUTE_WINDOW_DAYS, 7, 1, 60),
    autoCompleteDays: num(env.POLICY_AUTO_COMPLETE_DAYS, 7, 1, 60),
    cancelResponseHours: num(env.POLICY_CANCEL_RESPONSE_HOURS, 24, 1, 168),
    artisanResponseHours: num(env.POLICY_ARTISAN_RESPONSE_HOURS, 48, 1, 336),
    maxDispatchDays: num(env.POLICY_MAX_DISPATCH_DAYS, 15, 1, 60),
    defaultDispatchDays: num(env.POLICY_DEFAULT_DISPATCH_DAYS, 5, 1, 60),
    appealWindowDays: num(env.POLICY_APPEAL_WINDOW_DAYS, 14, 1, 90),
    maxQtyPerOrder: num(env.POLICY_MAX_QTY, 10, 1, 100),
    maxOpenComplaintsPerOrder: 3,
    platformFeeBps: num(env.PLATFORM_FEE_BPS, 0, 0, 3000),
    taxBps: num(env.TAX_BPS, 0, 0, 2800),
    shippingFlatPaise: num(env.SHIPPING_FLAT_PAISE, 6000, 0, 500_000),
    freeShippingAbovePaise: env.FREE_SHIPPING_ABOVE_PAISE ? num(env.FREE_SHIPPING_ABOVE_PAISE, 0) : null,
    codEnabled: env.COD_ENABLED === "true",
    codMaxPaise: num(env.COD_MAX_PAISE, 500_000, 0),
  };
}

export const snapshotPolicy = (p: Policy): PolicySnapshot => ({
  version: p.version,
  acceptWithinHours: p.acceptWithinHours,
  paymentWindowMinutes: p.paymentWindowMinutes,
  disputeWindowDays: p.disputeWindowDays,
  autoCompleteDays: p.autoCompleteDays,
  cancelResponseHours: p.cancelResponseHours,
  artisanResponseHours: p.artisanResponseHours,
});

/** The rules shown to the buyer before payment. Plain statements of what the system actually does. */
export function policyStatements(p: PolicySnapshot, mode: { gateway: boolean }): { en: string; hi: string }[] {
  const out = [
    {
      en: `The artisan must accept or reject your order within ${p.acceptWithinHours} hours. If they do not, the order is cancelled and any payment recorded is marked for refund.`,
      hi: `कारीगर को ${p.acceptWithinHours} घंटे में ऑर्डर स्वीकार या अस्वीकार करना होगा। नहीं करने पर ऑर्डर रद्द होगा और दिया गया भुगतान वापसी के लिए दर्ज होगा।`,
    },
    {
      en: "When accepting, the artisan promises a dispatch date. You will see it on your order. If it is missed, you are notified and the order is marked delayed. A delay alone is not treated as fraud.",
      hi: "स्वीकार करते समय कारीगर भेजने की तारीख़ बताता है। वह तारीख़ आपके ऑर्डर पर दिखेगी। चूकने पर आपको सूचना मिलेगी। सिर्फ़ देरी को धोखाधड़ी नहीं माना जाता।",
    },
    {
      en: "Before the item is shipped you can cancel. Before the artisan accepts, cancellation is immediate. After acceptance it goes to the artisan, and if they do not answer within " +
        `${p.cancelResponseHours} hours it is approved automatically.`,
      hi: `भेजने से पहले आप रद्द कर सकते हैं। स्वीकार होने से पहले रद्दीकरण तुरंत होता है। उसके बाद कारीगर को अनुरोध जाता है; ${p.cancelResponseHours} घंटे में जवाब न मिले तो अपने-आप मंज़ूर हो जाता है।`,
    },
    {
      en: `If something is wrong with a delivered item (wrong, damaged or not as described), report it within ${p.disputeWindowDays} days of delivery. The artisan gets a fair chance to respond, and a cooperative officer reviews both sides' evidence.`,
      hi: `डिलीवरी के बाद कोई समस्या (ग़लत, टूटा या विवरण से अलग) हो तो ${p.disputeWindowDays} दिन में बताइए। कारीगर को जवाब का मौक़ा मिलता है और सहकारी अधिकारी दोनों पक्षों के सबूत देखते हैं।`,
    },
    {
      en: "Refunds depend on the payment status, the order state and the evidence reviewed. Awaaz Dukaan does not insure orders and does not guarantee a refund in every case.",
      hi: "वापसी भुगतान की स्थिति, ऑर्डर की स्थिति और सबूतों पर निर्भर करती है। आवाज़ दुकान ऑर्डर का बीमा नहीं करती और हर मामले में वापसी की गारंटी नहीं देती।",
    },
  ];
  out.push(
    mode.gateway
      ? {
          en: "Your payment is made through a payment gateway and verified by our server before the order is confirmed. Refunds go back to the original payment method.",
          hi: "भुगतान पेमेंट गेटवे से होता है और ऑर्डर पक्का होने से पहले हमारा सर्वर उसे जाँचता है। वापसी उसी भुगतान माध्यम में लौटती है।",
        }
      : {
          en: "This is a direct UPI payment to the artisan. Awaaz Dukaan does not hold or receive this money and cannot refund it itself. If a refund is agreed, the artisan must send it and record the reference. We track it and can escalate.",
          hi: "यह कारीगर को सीधा UPI भुगतान है। यह पैसा आवाज़ दुकान के पास नहीं आता, इसलिए हम ख़ुद वापस नहीं कर सकते। वापसी तय होने पर कारीगर को भेजकर रेफ़रेंस दर्ज करना होगा। हम उसे ट्रैक करते हैं और ज़रूरत पर आगे बढ़ाते हैं।",
        },
  );
  return out;
}
