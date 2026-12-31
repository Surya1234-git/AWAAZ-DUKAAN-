// Seller settlement ledger. This is a RECORD of what is owed and when it becomes eligible. It does not move money:
// Awaaz Dukaan does not hold customer funds. Releasing a held payment needs Razorpay Route (activation + KYC'd linked accounts),
// which is not wired here. See docs/COMMERCE.md.
import { bpsOf } from "./money.ts";
import type { Deps } from "./orderCore.ts";
import { mutate } from "./db.ts";
import type { Order, Payment, Refund, Settlement } from "./types.ts";
import { CommerceError, nowIso } from "./util.ts";

export async function syncSettlement(d: Deps, order: Order): Promise<void> {
  const s = await d.db.get<Settlement>("settlements", order.id);
  if (!s) return;
  const refunds = await d.db.list<Refund>("refunds", { orderId: order.id });
  const refunded = refunds.filter((r) => r.status === "successful").reduce((n, r) => n + r.amountPaise, 0);
  const fee = bpsOf(Math.max(0, s.grossPaise - refunded), d.policy.platformFeeBps);
  let status: Settlement["status"] = s.status;
  if (s.status !== "released") {
    if (s.mode === "direct_to_artisan") status = refunded >= s.grossPaise ? "reversed" : "direct_to_artisan";
    else if (refunded >= s.grossPaise) status = "reversed";
    else if (order.status === "dispute_opened" || order.openComplaints > 0) status = "on_hold_dispute";
    else if (order.status === "completed") status = "eligible";
    else status = "pending_delivery";
  }
  const payable = Math.max(0, s.grossPaise - refunded - fee);
  if (status === s.status && payable === s.payablePaise && fee === s.platformFeePaise && refunded === s.refundedPaise) return;
  await mutate<Settlement>(d.db, "settlements", order.id, (cur) => ({
    next: { ...cur, status: cur.status === "released" ? "released" : status, platformFeePaise: fee, refundedPaise: refunded, payablePaise: payable, updatedAt: nowIso() },
  }));
}

export function newSettlement(d: Deps, order: Order, payment: Payment): Settlement {
  const direct = payment.method === "upi_direct";
  return {
    id: order.id,
    version: 1,
    createdAt: nowIso(),
    orderId: order.id,
    artisanId: order.artisanId,
    grossPaise: payment.amountPaise,
    platformFeePaise: bpsOf(payment.amountPaise, d.policy.platformFeeBps),
    refundedPaise: 0,
    payablePaise: payment.amountPaise - bpsOf(payment.amountPaise, d.policy.platformFeeBps),
    mode: direct ? "direct_to_artisan" : "platform_collected",
    status: direct ? "direct_to_artisan" : "pending_delivery",
    updatedAt: nowIso(),
  };
}

/** Records that an admin released an eligible settlement (money moved outside this system, e.g. a bank transfer or Razorpay Route). */
export async function recordSettlementRelease(d: Deps, adminName: string, orderId: string, reference: string): Promise<Settlement> {
  const ref = reference.trim().slice(0, 80);
  if (ref.length < 4) throw new CommerceError("reference_required", 400, "Enter the transfer reference.");
  const { doc } = await mutate<Settlement>(d.db, "settlements", orderId, (cur) => {
    if (cur.status !== "eligible") throw new CommerceError("not_eligible", 409, "Only an eligible settlement can be released.");
    return { next: { ...cur, status: "released", reference: ref, releasedBy: adminName, updatedAt: nowIso() } };
  });
  return doc;
}
