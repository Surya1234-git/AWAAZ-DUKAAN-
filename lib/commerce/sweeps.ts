// Time-based rules: deadlines, delays, automatic cancellations. Safe to run as often as you like (every step is idempotent).
// Triggered by: POST /api/admin/commerce {action:"run_sweeps"}, GET /api/cron/sweep (with CRON_SECRET), and opportunistically
// (throttled) when order lists load, because serverless hosts have no always-on process.
import { CATEGORIES } from "./complaintConfig.ts";
import { setStatus } from "./complaints.ts";
import { notify, OPS } from "./notify.ts";
import { annotate, links, SYSTEM, transition, type Deps } from "./orderCore.ts";
import { respondCancellation } from "./orders.ts";
import { startRefundFlow } from "./refunds.ts";
import { DISPATCH_PENDING } from "./states.ts";
import type { Complaint, Order, Payment } from "./types.ts";
import { addDays, isPast, nowIso } from "./util.ts";

export type SweepReport = Record<string, number>;

export async function runSweeps(d: Deps, now = nowIso()): Promise<SweepReport> {
  const rep: SweepReport = { expiredPayments: 0, acceptanceReminders: 0, acceptanceExpired: 0, markedDelayed: 0, cancelAutoApproved: 0, autoCompleted: 0, upiUnconfirmed: 0, complaintsEscalated: 0, complaintsClosed: 0 };
  const orders = await d.db.list<Order>("orders", {}, { limit: 1000 });
  const guard = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      console.warn("[sweep]", (e as Error).message);
    }
  };
  for (const o of orders) {
    await guard(async () => {
      const age = Date.parse(now) - Date.parse(o.createdAt);
      if (o.status === "pending_payment") {
        const pay = await d.db.get<Payment>("payments", (await import("./payments.ts")).paymentIdFor(o.id));
        if (pay?.status === "verification_pending" && age > 24 * 3600_000) {
          await notify(d.db, { to: OPS, event: "upi_unconfirmed", orderId: o.id, onceKey: "24h", link: links.admin(o.id), title: { en: "Artisan has not confirmed a UPI payment", hi: "कारीगर ने UPI भुगतान की पुष्टि नहीं की" }, body: { en: `Order ${o.id}: waiting over 24 hours.`, hi: `ऑर्डर ${o.id}: 24 घंटे से ज़्यादा।` } });
          rep.upiUnconfirmed++;
        } else if (pay?.status !== "verification_pending" && age > o.policy.paymentWindowMinutes * 60_000) {
          await transition(d, o.id, "cancelled", SYSTEM, { note: "Payment was not completed in time", patch: () => ({ cancelReason: "Payment window expired" }), silent: true });
          rep.expiredPayments++;
        }
      } else if (o.status === "awaiting_acceptance") {
        if (isPast(o.acceptBy, now)) {
          await transition(d, o.id, "cancelled", SYSTEM, { note: "The artisan did not respond in time", patch: () => ({ cancelReason: "Artisan did not accept within the deadline" }) });
          await startRefundFlow(d, o.id, "Artisan did not accept in time", "cancellation", SYSTEM);
          rep.acceptanceExpired++;
        } else if (Date.parse(o.acceptBy) - Date.parse(now) < 12 * 3600_000) {
          await notify(d.db, { to: { type: "artisan", id: o.artisanId }, event: "accept_deadline", orderId: o.id, onceKey: "12h", link: links.artisan(o.id), title: { en: "Order acceptance deadline is near", hi: "ऑर्डर स्वीकार करने की समय-सीमा पास" }, body: { en: `Accept or reject order ${o.id} before ${o.acceptBy.slice(0, 16).replace("T", " ")} UTC, or it will be cancelled and refunded.`, hi: `ऑर्डर ${o.id} को समय-सीमा से पहले स्वीकार या अस्वीकार कीजिए, नहीं तो रद्द होकर पैसे वापस होंगे।` } });
          rep.acceptanceReminders++;
        }
      } else if (DISPATCH_PENDING.includes(o.status) && !o.delayed && isPast(o.dispatchBy, now)) {
        await annotate(d, o.id, SYSTEM, `Promised dispatch date ${o.dispatchBy!.slice(0, 10)} passed; order marked delayed`, () => ({ delayed: true, delayedAt: now }));
        const t = { en: "Your order is delayed", hi: "आपका ऑर्डर देर से है" };
        await notify(d.db, { to: { type: "buyer", id: o.buyerId }, event: "order_delayed", orderId: o.id, link: links.buyer(o.id), title: t, body: { en: `The artisan's promised dispatch date (${o.dispatchBy!.slice(0, 10)}) has passed. You can raise a complaint or ask to cancel.`, hi: `कारीगर की वादा की गई तारीख़ (${o.dispatchBy!.slice(0, 10)}) निकल गई। आप शिकायत दर्ज कर सकते हैं या रद्द करने को कह सकते हैं।` } });
        await notify(d.db, { to: { type: "artisan", id: o.artisanId }, event: "order_delayed", orderId: o.id, link: links.artisan(o.id), title: t, body: { en: `Order ${o.id} is past its dispatch date. Please dispatch it or tell the buyer why.`, hi: `ऑर्डर ${o.id} भेजने की तारीख़ से आगे है। भेजिए या ख़रीदार को कारण बताइए।` } });
        await notify(d.db, { to: OPS, event: "order_not_dispatched", orderId: o.id, link: links.admin(o.id), title: { en: "Order not dispatched before deadline", hi: "समय-सीमा तक ऑर्डर नहीं भेजा गया" }, body: { en: `Order ${o.id} (artisan ${o.artisanId}).`, hi: `ऑर्डर ${o.id} (कारीगर ${o.artisanId})।` } });
        rep.markedDelayed++;
      } else if (o.status === "cancellation_requested" && o.cancelRequest && Date.parse(now) - Date.parse(o.cancelRequest.at) > o.policy.cancelResponseHours * 3600_000) {
        await respondCancellation(d, { role: "admin", name: "auto (no artisan response)" }, o.id, true, "Approved automatically: the artisan did not respond in time");
        rep.cancelAutoApproved++;
      } else if (o.status === "delivered" && o.openComplaints === 0 && o.deliveredAt && Date.parse(now) - Date.parse(o.deliveredAt) > o.policy.autoCompleteDays * 86_400_000) {
        await transition(d, o.id, "completed", SYSTEM, { note: "No problem reported within the review period", patch: () => ({ completedAt: now }) });
        rep.autoCompleted++;
      }
    });
  }
  const complaints = await d.db.list<Complaint>("complaints", {}, { limit: 1000 });
  for (const c of complaints) {
    await guard(async () => {
      if (c.status === "waiting_artisan" && isPast(c.artisanDueBy, now) && CATEGORIES[c.category].toSeller) {
        await setStatus(d, c.id, "escalated_admin", SYSTEM, "The artisan did not respond in time. Sent to our review team. The artisan can still respond.");
        await notify(d.db, { to: OPS, event: "artisan_no_response", complaintId: c.id, link: `/admin/commerce?complaint=${c.id}`, title: { en: "Artisan did not respond to a complaint", hi: "कारीगर ने शिकायत का जवाब नहीं दिया" }, body: { en: c.id, hi: c.id } });
        rep.complaintsEscalated++;
      } else if (["resolved", "rejected"].includes(c.status) && c.resolvedAt && isPast(addDays(c.resolvedAt, d.policy.appealWindowDays), now)) {
        await setStatus(d, c.id, "closed", SYSTEM, "The appeal period has ended.", { closedReason: "Appeal period ended" });
        rep.complaintsClosed++;
      }
    });
  }
  return rep;
}

/** Throttled hook for request handlers: at most one sweep per process every few minutes. */
let last = 0;
export async function maybeSweep(d: Deps, everyMs = 5 * 60_000): Promise<void> {
  if (Date.now() - last < everyMs) return;
  last = Date.now();
  await runSweeps(d).catch((e) => console.warn("[sweep]", (e as Error).message));
}
