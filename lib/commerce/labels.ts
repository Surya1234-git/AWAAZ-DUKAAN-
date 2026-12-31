// Client-safe labels (no Node imports), shared by the server and the browser bundle.
import type { ComplaintStatus, OrderPaymentStatus, OrderStatus } from "./types.ts";

export const STATUS_LABEL: Record<OrderStatus, { en: string; hi: string; tone: "ok" | "warn" | "bad" | "info" | "neutral" }> = {
  pending_payment: { en: "Pending payment", hi: "भुगतान बाक़ी", tone: "warn" },
  payment_confirmed: { en: "Payment confirmed", hi: "भुगतान पक्का", tone: "ok" },
  awaiting_acceptance: { en: "Awaiting artisan", hi: "कारीगर की स्वीकृति बाक़ी", tone: "info" },
  accepted: { en: "Accepted", hi: "स्वीकार", tone: "ok" },
  rejected: { en: "Rejected", hi: "अस्वीकार", tone: "bad" },
  preparing: { en: "Being prepared", hi: "तैयार हो रहा है", tone: "info" },
  ready_for_pickup: { en: "Ready for pickup", hi: "पिकअप के लिए तैयार", tone: "info" },
  pickup_scheduled: { en: "Pickup scheduled", hi: "पिकअप तय", tone: "info" },
  shipped: { en: "Shipped", hi: "भेज दिया गया", tone: "ok" },
  in_transit: { en: "In transit", hi: "रास्ते में", tone: "info" },
  out_for_delivery: { en: "Out for delivery", hi: "डिलीवरी के लिए निकला", tone: "info" },
  delivered: { en: "Delivered", hi: "पहुँच गया", tone: "ok" },
  delivery_failed: { en: "Delivery problem", hi: "डिलीवरी में दिक़्क़त", tone: "bad" },
  cancellation_requested: { en: "Cancellation requested", hi: "रद्द करने का अनुरोध", tone: "warn" },
  cancelled: { en: "Cancelled", hi: "रद्द", tone: "neutral" },
  refund_initiated: { en: "Refund started", hi: "वापसी शुरू", tone: "warn" },
  refund_processing: { en: "Refund processing", hi: "वापसी जारी", tone: "warn" },
  refunded: { en: "Refunded", hi: "पैसे वापस", tone: "ok" },
  dispute_opened: { en: "Under dispute", hi: "विवाद की जाँच", tone: "warn" },
  dispute_resolved: { en: "Dispute resolved", hi: "विवाद सुलझा", tone: "ok" },
  completed: { en: "Completed", hi: "पूरा हुआ", tone: "ok" },
};

export const PAYMENT_LABEL: Record<OrderPaymentStatus, { en: string; hi: string; tone: "ok" | "warn" | "bad" | "info" | "neutral" }> = {
  unpaid: { en: "Unpaid", hi: "भुगतान बाक़ी", tone: "warn" },
  pending: { en: "Payment pending", hi: "भुगतान जारी", tone: "warn" },
  verification_pending: { en: "Being verified", hi: "जाँच में", tone: "warn" },
  paid: { en: "Paid", hi: "भुगतान हुआ", tone: "ok" },
  failed: { en: "Payment failed", hi: "भुगतान विफल", tone: "bad" },
  cod_due: { en: "Pay on delivery", hi: "डिलीवरी पर भुगतान", tone: "info" },
  refund_requested: { en: "Refund requested", hi: "वापसी माँगी गई", tone: "warn" },
  refund_processing: { en: "Refund processing", hi: "वापसी जारी", tone: "warn" },
  refunded: { en: "Refunded", hi: "पैसे वापस", tone: "ok" },
  partially_refunded: { en: "Partly refunded", hi: "आंशिक वापसी", tone: "ok" },
  refund_failed: { en: "Refund problem", hi: "वापसी में दिक़्क़त", tone: "bad" },
};

export const COMPLAINT_STATUS_LABEL: Record<ComplaintStatus, { en: string; hi: string; tone: "ok" | "warn" | "bad" | "info" | "neutral" }> = {
  open: { en: "Open", hi: "दर्ज", tone: "info" },
  under_review: { en: "Under review", hi: "जाँच में", tone: "info" },
  waiting_artisan: { en: "Waiting for artisan", hi: "कारीगर के जवाब का इंतज़ार", tone: "warn" },
  waiting_buyer: { en: "Waiting for your evidence", hi: "आपके सबूत का इंतज़ार", tone: "warn" },
  escalated_admin: { en: "With our review team", hi: "हमारी टीम के पास", tone: "info" },
  resolution_proposed: { en: "Resolution proposed", hi: "समाधान प्रस्तावित", tone: "warn" },
  resolved: { en: "Resolved", hi: "सुलझा", tone: "ok" },
  rejected: { en: "Not upheld (explained)", hi: "स्वीकार नहीं (कारण सहित)", tone: "neutral" },
  closed: { en: "Closed", hi: "बंद", tone: "neutral" },
  reopened: { en: "Reopened", hi: "फिर खोला गया", tone: "info" },
};
