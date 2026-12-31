import type { ComplaintCategory, EvidenceKind } from "./types.ts";

export type Question = { id: string; en: string; hi: string; type: "yesno" | "text" | "choice"; choices?: string[]; required?: boolean };
export type CategoryDef = {
  en: string;
  hi: string;
  blurb: { en: string };
  /** Needs an order to attach to. */
  needsOrder: boolean;
  /** The artisan is asked to respond. Fraud reports go to our team only. */
  toSeller: boolean;
  questions: Question[];
  evidence: EvidenceKind[];
};

const yn = (id: string, en: string, hi: string, required = true): Question => ({ id, en, hi, type: "yesno", required });

export const CATEGORIES: Record<ComplaintCategory, CategoryDef> = {
  not_delivered: {
    en: "Product not delivered", hi: "सामान नहीं पहुँचा", blurb: { en: "Shipped, but it has not reached you." }, needsOrder: true, toSeller: true,
    questions: [
      yn("tracking_says_delivered", "Does the tracking say “Delivered”?", "क्या ट्रैकिंग में “Delivered” लिखा है?"),
      yn("checked_neighbours", "Have you checked with family, neighbours or the building reception?", "क्या आपने घर, पड़ोस या रिसेप्शन पर पूछा?"),
      { id: "expected", en: "When did you expect it?", hi: "आपको कब तक उम्मीद थी?", type: "text" },
    ],
    evidence: ["courier_screenshot", "communication", "payment_receipt"],
  },
  not_dispatched: {
    en: "Order not dispatched", hi: "ऑर्डर भेजा नहीं गया", blurb: { en: "The promised dispatch date has passed." }, needsOrder: true, toSeller: true,
    questions: [yn("contacted", "Have you contacted the artisan about this?", "क्या आपने कारीगर से बात की?"), { id: "reply", en: "What did they say, if anything?", hi: "उन्होंने क्या कहा?", type: "text" }],
    evidence: ["communication", "payment_receipt"],
  },
  wrong_product: {
    en: "Wrong product received", hi: "ग़लत सामान मिला", blurb: { en: "You received something different from what you ordered." }, needsOrder: true, toSeller: true,
    questions: [{ id: "received", en: "What did you receive?", hi: "आपको क्या मिला?", type: "text", required: true }, yn("unopened", "Is it unused and in the original packing?", "क्या यह इस्तेमाल नहीं हुआ और पैकिंग में है?")],
    evidence: ["product_photo", "package_photo"],
  },
  damaged_product: {
    en: "Damaged product received", hi: "टूटा / ख़राब सामान मिला", blurb: { en: "It arrived broken or damaged." }, needsOrder: true, toSeller: true,
    questions: [yn("packaging_damaged", "Was the outer packaging damaged too?", "क्या बाहर की पैकिंग भी ख़राब थी?"), { id: "damage", en: "Describe the damage", hi: "नुक़सान बताइए", type: "text", required: true }],
    evidence: ["product_photo", "package_photo"],
  },
  not_as_described: {
    en: "Different from the description", hi: "विवरण से काफ़ी अलग", blurb: { en: "Material, size, colour or craft is not what the listing said." }, needsOrder: true, toSeller: true,
    questions: [{ id: "difference", en: "What is different from the listing?", hi: "लिस्टिंग से क्या अलग है?", type: "text", required: true }],
    evidence: ["product_photo"],
  },
  payment_not_confirmed: {
    en: "Money deducted but order not confirmed", hi: "पैसे कटे पर ऑर्डर पक्का नहीं", blurb: { en: "Your bank or UPI app shows a debit, but the order is not confirmed." }, needsOrder: false, toSeller: false,
    questions: [{ id: "utr", en: "Transaction / UTR reference", hi: "ट्रांज़ैक्शन / UTR नंबर", type: "text", required: true }, { id: "paid_on", en: "Date and time of payment", hi: "भुगतान की तारीख़ और समय", type: "text" }],
    evidence: ["payment_receipt", "transaction_reference"],
  },
  refund_not_received: {
    en: "Refund not received", hi: "वापसी के पैसे नहीं मिले", blurb: { en: "A refund was promised or marked complete but the money has not arrived." }, needsOrder: true, toSeller: true,
    questions: [yn("bank_checked", "Have you checked your account statement, including the original payment method?", "क्या आपने बैंक स्टेटमेंट/भुगतान माध्यम देखा?"), { id: "refund_ref", en: "Refund reference shown to you (if any)", hi: "वापसी का रेफ़रेंस (अगर मिला हो)", type: "text" }],
    evidence: ["payment_receipt", "transaction_reference"],
  },
  seller_unresponsive: {
    en: "Seller not responding", hi: "कारीगर जवाब नहीं दे रहा", blurb: { en: "You have tried to reach the artisan with no answer." }, needsOrder: true, toSeller: true,
    questions: [{ id: "tried", en: "How did you try to reach them, and when?", hi: "आपने कैसे और कब संपर्क किया?", type: "text", required: true }],
    evidence: ["communication"],
  },
  suspected_fraud: {
    en: "Suspected online fraud", hi: "ऑनलाइन धोखाधड़ी का शक", blurb: { en: "You think you were deliberately cheated, or money left your account without your approval." }, needsOrder: false, toSeller: false,
    questions: [
      { id: "what", en: "What makes you suspect fraud?", hi: "आपको धोखाधड़ी का शक क्यों है?", type: "text", required: true },
      yn("unauthorised", "Did money leave your account without your approval?", "क्या आपकी जानकारी के बिना पैसे कटे?"),
      yn("contacted_bank", "Have you contacted your bank or UPI app?", "क्या आपने अपने बैंक/UPI ऐप से संपर्क किया?"),
    ],
    evidence: ["payment_receipt", "transaction_reference", "communication"],
  },
  other: {
    en: "Other issue", hi: "कोई और समस्या", blurb: { en: "Something else about an order or payment." }, needsOrder: false, toSeller: false,
    questions: [], evidence: ["other", "communication"],
  },
};

export const EVIDENCE_LABELS: Record<EvidenceKind, { en: string; hi: string }> = {
  payment_receipt: { en: "Payment receipt", hi: "भुगतान की रसीद" },
  transaction_reference: { en: "Transaction reference", hi: "ट्रांज़ैक्शन रेफ़रेंस" },
  product_photo: { en: "Product photo", hi: "सामान की फ़ोटो" },
  package_photo: { en: "Package photo", hi: "पैकेट की फ़ोटो" },
  courier_screenshot: { en: "Courier tracking screenshot", hi: "कूरियर ट्रैकिंग स्क्रीनशॉट" },
  communication: { en: "Chat / message screenshot", hi: "चैट / संदेश का स्क्रीनशॉट" },
  dispatch_proof: { en: "Dispatch proof", hi: "भेजने का सबूत" },
  other: { en: "Other", hi: "अन्य" },
};

export const isCategory = (v: unknown): v is ComplaintCategory => typeof v === "string" && v in CATEGORIES;

/** Evidence kinds an artisan may see. Payment receipts and bank references stay between the buyer and our team. */
export const SELLER_HIDDEN_KINDS: EvidenceKind[] = ["payment_receipt", "transaction_reference"];
