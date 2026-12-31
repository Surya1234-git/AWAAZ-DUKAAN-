import type { Paise } from "./money.ts";

/* ------------------------------ identity ------------------------------ */
export type Role = "buyer" | "artisan" | "admin" | "system" | "courier";
export type ActorRef = { role: Role; id?: string; name?: string };

export type Base = { id: string; version: number; createdAt: string };

export type Buyer = Base & { name: string; phone: string; tokenHash: string };

export type Address = {
  fullName: string;
  phone: string; // digits with country code
  house: string;
  street: string;
  city: string; // village / town / city
  district: string;
  state: string;
  pin: string;
  instructions?: string;
};

/* ------------------------------ orders ------------------------------ */
export const ORDER_STATUSES = [
  "pending_payment", "payment_confirmed", "awaiting_acceptance", "accepted", "rejected", "preparing",
  "ready_for_pickup", "pickup_scheduled", "shipped", "in_transit", "out_for_delivery", "delivered",
  "delivery_failed", "cancellation_requested", "cancelled", "refund_initiated", "refund_processing",
  "refunded", "dispute_opened", "dispute_resolved", "completed",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export type PaymentMethod = "razorpay" | "upi_direct" | "cod";
export type OrderPaymentStatus =
  | "unpaid" | "pending" | "verification_pending" | "paid" | "failed" | "cod_due"
  | "refund_requested" | "refund_processing" | "refunded" | "partially_refunded" | "refund_failed";

export type OrderItem = {
  productId: string;
  title_hi: string;
  title_en: string;
  quantity: number;
  unitPricePaise: Paise; // the agreed price at order time; later price edits never change it
  productSignature?: string; // Ed25519 signature of the signed product record at order time
  productKeyId?: string;
};

export type PolicySnapshot = {
  version: string;
  acceptWithinHours: number;
  paymentWindowMinutes: number;
  disputeWindowDays: number;
  autoCompleteDays: number;
  cancelResponseHours: number;
  artisanResponseHours: number;
};

export type Order = Base & {
  buyerId: string;
  artisanId: string;
  items: OrderItem[];
  amounts: { subtotal: Paise; shipping: Paise; tax: Paise; discount: Paise; total: Paise };
  /** Present when DATA_ENCRYPTION_KEY is not set. Otherwise `addressEnc` holds the sealed address. */
  address?: Address;
  addressEnc?: string;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  paymentMethod: PaymentMethod;
  acceptBy: string;
  dispatchBy?: string;
  delayed: boolean;
  delayedAt?: string;
  statusBeforeCancel?: OrderStatus;
  cancelRequest?: { by: "buyer"; reason: string; at: string };
  rejection?: { reason: string; at: string };
  cancelReason?: string;
  deliveredAt?: string;
  deliveryEvidence?: { source: "courier" | "buyer_confirmation" | "admin"; ref?: string; at: string };
  completedAt?: string;
  shipmentId?: string;
  openComplaints: number;
  historySeq: number;
  policy: PolicySnapshot;
  idempotencyKey: string;
  snapshotImage: boolean;
  updatedAt: string;
};

export type OrderHistory = Base & {
  orderId: string;
  seq: number;
  from: OrderStatus | null;
  to: OrderStatus;
  actorRole: Role;
  actorId?: string;
  actorName?: string;
  note?: string;
};

/* ------------------------------ payments ------------------------------ */
export type PaymentStatus = "initiated" | "pending" | "verification_pending" | "successful" | "failed" | "cod_due";
export type Payment = Base & {
  orderId: string;
  method: PaymentMethod;
  provider: string;
  status: PaymentStatus;
  amountPaise: Paise;
  currency: "INR";
  attempt: number;
  gatewayRef?: string; // e.g. Razorpay payment link id
  gatewayPaymentId?: string;
  paymentUrl?: string;
  methodDetail?: string; // e.g. upi / card / netbanking as reported by the gateway
  utr?: string; // buyer-supplied UPI reference (upi_direct)
  paidAt?: string;
  verification: "none" | "gateway_signature" | "gateway_api" | "webhook" | "seller_confirmed";
  failureReason?: string;
  updatedAt: string;
};

export type RefundStatus = "requested" | "processing" | "successful" | "failed";
export type Refund = Base & {
  orderId: string;
  paymentId: string;
  amountPaise: Paise;
  reason: string;
  source: "cancellation" | "rejection" | "complaint" | "late_payment" | "lost_parcel" | "admin";
  mode: "gateway" | "manual_upi";
  status: RefundStatus;
  gatewayRefundId?: string;
  reference?: string; // gateway ref, or the refund UTR entered for a manual refund
  failureReason?: string;
  requestedBy: string;
  approvedBy?: string;
  completedAt?: string;
  updatedAt: string;
};

export type Settlement = Base & {
  orderId: string;
  artisanId: string;
  grossPaise: Paise;
  platformFeePaise: Paise;
  refundedPaise: Paise;
  payablePaise: Paise;
  mode: "direct_to_artisan" | "platform_collected";
  status: "pending_delivery" | "eligible" | "on_hold_dispute" | "released" | "reversed" | "direct_to_artisan";
  reference?: string;
  releasedBy?: string;
  updatedAt: string;
};

/* ------------------------------ shipping ------------------------------ */
export type ShipmentStatus = "booked" | "picked_up" | "in_transit" | "out_for_delivery" | "delivered" | "failed" | "cancelled";
export type Shipment = Base & {
  orderId: string;
  artisanId: string;
  mode: "manual" | "api";
  provider: string; // "manual" | "shiprocket" ...
  status: ShipmentStatus;
  courierName: string;
  awb: string;
  trackingUrl?: string;
  providerOrderId?: string;
  providerShipmentId?: string;
  pickupScheduledAt?: string;
  expectedDelivery?: string;
  packagePhotoIds: string[];
  shippingChargePaise?: Paise;
  lastEventAt?: string;
  updatedAt: string;
};

export type NormalizedEvent =
  | "picked_up" | "in_transit" | "reached_hub" | "out_for_delivery" | "delivered"
  | "delivery_failed" | "rto" | "lost" | "damaged" | "delayed" | "pickup_exception" | "unknown";

export type TrackingEvent = Base & {
  orderId: string;
  shipmentId: string;
  event: NormalizedEvent;
  rawStatus: string;
  location?: string;
  description?: string;
  occurredAt: string;
  source: "courier_webhook" | "courier_api" | "manual";
};

/* ------------------------------ complaints ------------------------------ */
export const COMPLAINT_STATUSES = [
  "open", "under_review", "waiting_artisan", "waiting_buyer", "escalated_admin",
  "resolution_proposed", "resolved", "rejected", "closed", "reopened",
] as const;
export type ComplaintStatus = (typeof COMPLAINT_STATUSES)[number];

export type ComplaintCategory =
  | "not_delivered" | "not_dispatched" | "wrong_product" | "damaged_product" | "not_as_described"
  | "payment_not_confirmed" | "refund_not_received" | "seller_unresponsive" | "suspected_fraud" | "other";

export type Complaint = Base & {
  orderId?: string;
  buyerId: string;
  artisanId?: string;
  category: ComplaintCategory;
  summary: string;
  details: string;
  incidentDate: string;
  amountPaise: Paise;
  desiredResolution: "refund" | "replacement" | "reshipment" | "other";
  answers: Record<string, string>;
  transactionRef?: string;
  status: ComplaintStatus;
  assignedTo?: string;
  artisanDueBy?: string;
  autoReview: AutoReview;
  resolutionId?: string;
  referral?: "consumer_helpline" | "cyber_police";
  reopenedCount: number;
  resolvedAt?: string;
  closedReason?: string;
  statusSeq: number;
  updatedAt: string;
};

export type AutoReview = {
  at: string;
  orderStatus?: OrderStatus;
  paymentStatus?: OrderPaymentStatus;
  shipmentStatus?: ShipmentStatus;
  trackingEvents: number;
  lastTrackingAt?: string;
  delayed: boolean;
  daysPastDispatchBy?: number;
  findings: { code: string; en: string }[];
};

export type ComplaintMessage = Base & {
  complaintId: string;
  authorRole: Role;
  authorId?: string;
  authorName?: string;
  body: string;
  /** "internal" notes are visible to admins only. */
  visibility: "all" | "internal";
  kind: "message" | "status" | "system";
};

export type EvidenceKind = "payment_receipt" | "transaction_reference" | "product_photo" | "package_photo" | "courier_screenshot" | "communication" | "dispatch_proof" | "other";
export type Evidence = Base & {
  complaintId: string;
  orderId?: string;
  uploadedByRole: Role;
  uploadedById?: string;
  kind: EvidenceKind;
  fileName: string;
  mime: string;
  size: number;
  sha256: string;
  scan: "not_scanned" | "clean" | "infected";
};

export type ResolutionType = "refund" | "replacement" | "reshipment" | "delivery_confirmed" | "rejected" | "escalation_required";
export type Resolution = Base & {
  complaintId: string;
  type: ResolutionType;
  refundAmountPaise?: Paise;
  explanation: string;
  proposedBy: string;
  status: "proposed" | "accepted" | "declined" | "final";
  decidedAt?: string;
  executed?: boolean;
};

/* ------------------------------ notifications and audit ------------------------------ */
export type Bilingual = { en: string; hi: string };
export type Notification = Base & {
  recipientType: "buyer" | "artisan" | "admin";
  recipientId: string;
  event: string;
  title: Bilingual;
  body: Bilingual;
  link?: string;
  orderId?: string;
  complaintId?: string;
  read: boolean;
};

export type AuditEntry = Base & {
  subject: string;
  seq: number;
  actorRole: Role;
  actorId?: string;
  actorName?: string;
  action: string;
  detail: Record<string, unknown>;
  prevHash: string;
  hash: string;
};

export type SellerSettings = Base & {
  pickup?: Address;
  defaultDispatchDays?: number;
  updatedAt: string;
};
export type ProductSettings = Base & {
  /** undefined = made to order (not tracked). */
  stock?: number;
  updatedAt: string;
};
export type DedupeKey = Base & { note?: string };
