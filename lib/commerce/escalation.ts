// Where a buyer can go next. We point to official channels; we do not file anything on the buyer's behalf and we
// do not decide whether an offence has happened. Contact details checked against consumerhelpline.gov.in and the cybercrime portal.
import type { Complaint, ComplaintCategory, Order } from "./types.ts";

export const OFFICIAL = {
  consumerHelpline: {
    name: "National Consumer Helpline",
    phone: "1915", altPhone: "1800-11-4000", whatsapp: "8800001915", sms: "8800001915", hours: "8 AM to 8 PM, except national holidays",
    url: "https://consumerhelpline.gov.in/",
  },
  cybercrime: { name: "National Cyber Crime Reporting Portal", url: "https://cybercrime.gov.in/", helpline: "1930", helplineName: "Cyber Financial Fraud Helpline" },
  police: { name: "Emergency Police Assistance", phone: "112" },
} as const;

export type Level = 1 | 2 | 3;
export type Advice = {
  level: Level;
  headline: { en: string; hi: string };
  steps: { en: string; hi: string }[];
  channels: ("awaaz" | "consumer_helpline" | "cybercrime" | "bank")[];
  /** Always shown. */
  caveat: { en: string };
};

const CAVEAT = { en: "Awaaz Dukaan is not a police department, government authority or legal service. Whether something is a criminal offence is decided by the competent authorities. This guidance is general help, not a legal opinion." };

export function adviceFor(input: { category: ComplaintCategory; complaint?: Pick<Complaint, "status" | "createdAt" | "reopenedCount"> | null; order?: Pick<Order, "status" | "delayed"> | null; unauthorisedDebit?: boolean; now?: string }): Advice {
  const { category, complaint, order } = input;
  const now = Date.parse(input.now ?? new Date().toISOString());
  const ageDays = complaint ? (now - Date.parse(complaint.createdAt)) / 86_400_000 : 0;

  // Money left the account without approval: bank first, then 1930 (the helpline asks for quick action).
  if (input.unauthorisedDebit || (category === "suspected_fraud" && input.unauthorisedDebit !== false)) {
    return {
      level: 3,
      headline: { en: "Act quickly if money left your account without your approval", hi: "बिना अनुमति पैसे कटे हों तो तुरंत कार्रवाई कीजिए" },
      steps: [
        { en: "Contact your bank or UPI app straight away and ask them to block or flag the transaction.", hi: "तुरंत अपने बैंक या UPI ऐप से संपर्क कीजिए और लेन-देन रोकने/चिह्नित करने को कहिए।" },
        { en: "Call 1930 (Cyber Financial Fraud Helpline) as soon as possible, and report on cybercrime.gov.in.", hi: "जल्द से जल्द 1930 (साइबर वित्तीय धोखाधड़ी हेल्पलाइन) पर कॉल कीजिए और cybercrime.gov.in पर रिपोर्ट कीजिए।" },
        { en: "Keep your payment receipt, the transaction reference and any chats. Do not delete anything.", hi: "भुगतान की रसीद, ट्रांज़ैक्शन रेफ़रेंस और चैट संभालकर रखिए। कुछ मत मिटाइए।" },
        { en: "If you are in immediate danger, call 112.", hi: "तुरंत ख़तरा हो तो 112 पर कॉल कीजिए।" },
      ],
      channels: ["bank", "cybercrime", "awaaz"], caveat: CAVEAT,
    };
  }
  if (category === "suspected_fraud") {
    return {
      level: 3,
      headline: { en: "Preserve your records. You can report suspected online fraud officially", hi: "अपने रिकॉर्ड सुरक्षित रखिए। संदिग्ध ऑनलाइन धोखाधड़ी की आधिकारिक रिपोर्ट कर सकते हैं" },
      steps: [
        { en: "Keep the payment receipt and communication records safe.", hi: "भुगतान की रसीद और बातचीत के रिकॉर्ड सुरक्षित रखिए।" },
        { en: "If you suspect online financial fraud, you can call 1930 and report on cybercrime.gov.in.", hi: "ऑनलाइन वित्तीय धोखाधड़ी का शक हो तो 1930 पर कॉल और cybercrime.gov.in पर रिपोर्ट कर सकते हैं।" },
        { en: "You can also prepare a report from this complaint to help you fill the official form. It is not sent anywhere.", hi: "आधिकारिक फ़ॉर्म भरने में मदद के लिए इस शिकायत से रिपोर्ट बना सकते हैं। यह कहीं भेजी नहीं जाती।" },
      ],
      channels: ["awaaz", "cybercrime"], caveat: CAVEAT,
    };
  }
  if (category === "payment_not_confirmed") {
    return {
      level: 1,
      headline: { en: "Share your transaction reference with us first", hi: "पहले अपना ट्रांज़ैक्शन रेफ़रेंस हमें दीजिए" },
      steps: [
        { en: "Upload the receipt or screenshot of the debit. We check it against the payment records.", hi: "डेबिट की रसीद या स्क्रीनशॉट अपलोड कीजिए। हम उसे भुगतान रिकॉर्ड से मिलाते हैं।" },
        { en: "If the money was taken without your approval, contact your bank and call 1930.", hi: "बिना अनुमति पैसे कटे हों तो बैंक से संपर्क कीजिए और 1930 पर कॉल कीजिए।" },
      ],
      channels: ["awaaz", "bank"], caveat: CAVEAT,
    };
  }
  const unresolved = complaint && !["resolved", "closed"].includes(complaint.status);
  const rejectedOrReopened = complaint && (complaint.status === "rejected" || complaint.reopenedCount > 0);
  if (complaint && (rejectedOrReopened || (unresolved && ageDays >= 15) || complaint.status === "escalated_admin" && ageDays >= 7)) {
    return {
      level: 2,
      headline: { en: "Still not resolved? You can approach the National Consumer Helpline", hi: "अभी भी हल नहीं हुआ? राष्ट्रीय उपभोक्ता हेल्पलाइन से संपर्क कर सकते हैं" },
      steps: [
        { en: "Call 1915 (8 AM to 8 PM), WhatsApp 8800001915, or register on consumerhelpline.gov.in.", hi: "1915 (सुबह 8 से रात 8) पर कॉल, WhatsApp 8800001915, या consumerhelpline.gov.in पर दर्ज कीजिए।" },
        { en: "Keep your order ID, complaint ID and our decision handy. You can prepare a report from this complaint.", hi: "ऑर्डर ID, शिकायत ID और हमारा निर्णय पास रखिए। इस शिकायत से रिपोर्ट बना सकते हैं।" },
      ],
      channels: ["awaaz", "consumer_helpline"], caveat: CAVEAT,
    };
  }
  const sellerSilent = category === "seller_unresponsive" || (category === "not_dispatched" && order?.delayed);
  if (sellerSilent && ageDays >= 7) {
    return {
      level: 2,
      headline: { en: "The seller has not responded. You can also approach the Consumer Helpline", hi: "कारीगर का जवाब नहीं आया। उपभोक्ता हेल्पलाइन से भी संपर्क कर सकते हैं" },
      steps: [
        { en: "Our team is already looking at this. Keep your payment receipt and messages.", hi: "हमारी टीम इसे देख रही है। भुगतान रसीद और संदेश सुरक्षित रखिए।" },
        { en: "If you suspect the seller has deliberately disappeared with your money, preserve all records and consider reporting through the official cybercrime channel (1930, cybercrime.gov.in).", hi: "लगे कि विक्रेता जानबूझकर पैसे लेकर ग़ायब हो गया है तो सारे रिकॉर्ड सुरक्षित रखिए और आधिकारिक साइबर क्राइम चैनल (1930, cybercrime.gov.in) पर रिपोर्ट पर विचार कीजिए।" },
      ],
      channels: ["awaaz", "consumer_helpline", "cybercrime"], caveat: CAVEAT,
    };
  }
  const L1: Partial<Record<ComplaintCategory, { en: string; hi: string }>> = {
    not_dispatched: { en: "First contact Awaaz Dukaan support and raise a non-delivery complaint. A delay by itself is not treated as fraud.", hi: "पहले आवाज़ दुकान सपोर्ट से संपर्क कीजिए और शिकायत दर्ज कीजिए। सिर्फ़ देरी को धोखाधड़ी नहीं माना जाता।" },
    not_delivered: { en: "Raise a non-delivery complaint so we can check the courier's records and the artisan's response.", hi: "डिलीवरी न होने की शिकायत दर्ज कीजिए ताकि हम कूरियर रिकॉर्ड और कारीगर का जवाब देख सकें।" },
    damaged_product: { en: "Upload photographs of the product and packaging, and ask for a replacement or refund here.", hi: "सामान और पैकिंग की फ़ोटो अपलोड कीजिए और यहीं बदलने या पैसे वापसी की माँग कीजिए।" },
    wrong_product: { en: "Upload photographs of what you received and ask for a replacement or refund here.", hi: "जो मिला उसकी फ़ोटो अपलोड कीजिए और यहीं बदलने या वापसी की माँग कीजिए।" },
    refund_not_received: { en: "Check your statement, then tell us the refund reference. We will follow it up.", hi: "स्टेटमेंट देखिए, फिर हमें वापसी का रेफ़रेंस बताइए। हम पीछा करेंगे।" },
  };
  const line = L1[category] ?? { en: "Describe the problem and add evidence. The artisan gets a chance to respond and our team reviews both sides.", hi: "समस्या बताइए और सबूत जोड़िए। कारीगर को जवाब का मौक़ा मिलता है और हमारी टीम दोनों पक्ष देखती है।" };
  return { level: 1, headline: { en: "Start with Awaaz Dukaan support", hi: "पहले आवाज़ दुकान सपोर्ट से शुरू कीजिए" }, steps: [line], channels: ["awaaz"], caveat: CAVEAT };
}
