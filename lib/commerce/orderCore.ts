// The single place where an order changes status. Nothing else writes `order.status`.
import { appendAudit } from "./audit.ts";
import { mutate, type Db, type Op } from "./db.ts";
import { assertTransition } from "./states.ts";
import { notify, OPS, type NotifyInput } from "./notify.ts";
import type { Directory } from "./ports.ts";
import type { Policy } from "./policy.ts";
import { syncSettlement } from "./settlements.ts";
import type { ActorRef, Order, OrderHistory, OrderStatus } from "./types.ts";
import { nowIso, CommerceError } from "./util.ts";

export type Deps = { db: Db; dir: Directory; policy: Policy };

export const SYSTEM: ActorRef = { role: "system", name: "system" };

export function historyOp(order: Order, from: OrderStatus | null, to: OrderStatus, actor: ActorRef, note?: string): Op {
  const doc: OrderHistory = {
    id: `${order.id}_${order.historySeq}`,
    version: 1,
    createdAt: nowIso(),
    orderId: order.id,
    seq: order.historySeq,
    from,
    to,
    actorRole: actor.role,
    actorId: actor.id,
    actorName: actor.name,
    ...(note ? { note } : {}),
  };
  return { kind: "insert", coll: "order_history", doc };
}

export type TransitionOpts = {
  note?: string;
  /** Throws if this actor may not act on this order (ownership checks). Runs on fresh data every attempt. */
  guard?: (o: Order) => void;
  patch?: (o: Order) => Partial<Order>;
  extra?: (o: Order) => Op[];
  silent?: boolean;
};

export async function transition(d: Deps, orderId: string, to: OrderStatus, actor: ActorRef, opts: TransitionOpts = {}): Promise<Order> {
  let from: OrderStatus = "pending_payment";
  const { doc } = await mutate<Order>(d.db, "orders", orderId, (cur) => {
    opts.guard?.(cur);
    assertTransition(cur.status, to, actor.role, { statusBeforeCancel: cur.statusBeforeCancel });
    from = cur.status;
    const at = nowIso();
    const next: Order = { ...cur, ...(opts.patch?.(cur) ?? {}), status: to, updatedAt: at, historySeq: cur.historySeq + 1 };
    if (cur.status === "cancellation_requested" && to !== "cancellation_requested") {
      next.statusBeforeCancel = undefined;
      next.cancelRequest = to === "cancelled" ? cur.cancelRequest : undefined;
    }
    return { next, extra: [historyOp(next, cur.status, to, actor, opts.note), ...(opts.extra?.(next) ?? [])] };
  });
  await appendAudit(d.db, orderId, actor, `order.${to}`, { from, to, ...(opts.note ? { note: opts.note } : {}) }).catch((e) => console.warn("[audit]", (e as Error).message));
  if (!opts.silent) await notifyTransition(d, doc, from, to, actor);
  await syncSettlement(d, doc).catch((e) => console.warn("[settlement]", (e as Error).message));
  return doc;
}

/** Adds a history line without changing status (e.g. "marked delayed"). Still atomic and audited. */
export async function annotate(d: Deps, orderId: string, actor: ActorRef, note: string, patch: (o: Order) => Partial<Order>): Promise<Order> {
  const { doc } = await mutate<Order>(d.db, "orders", orderId, (cur) => {
    const next: Order = { ...cur, ...patch(cur), updatedAt: nowIso(), historySeq: cur.historySeq + 1 };
    return { next, extra: [historyOp(next, cur.status, cur.status, actor, note)] };
  });
  await appendAudit(d.db, orderId, actor, "order.note", { status: doc.status, note }).catch(() => {});
  return doc;
}

export const links = {
  buyer: (id: string) => `/my-orders/${id}`,
  artisan: (id: string) => `/dashboard/orders/${id}`,
  admin: (id: string) => `/admin/commerce?order=${id}`,
};

const title = (o: Order, d: Deps) => o.items[0]?.title_en ?? d.policy.version;

async function notifyTransition(d: Deps, o: Order, from: OrderStatus, to: OrderStatus, actor: ActorRef): Promise<void> {
  const B = { type: "buyer", id: o.buyerId } as const;
  const A = { type: "artisan", id: o.artisanId } as const;
  const base = { orderId: o.id };
  const item = title(o, d);
  const send = (n: Omit<NotifyInput, "orderId">) => notify(d.db, { ...base, ...n });
  const lb = links.buyer(o.id);
  const la = links.artisan(o.id);
  const by = actor.role === "admin" ? " (by Awaaz Dukaan support)" : "";
  switch (to) {
    case "payment_confirmed":
      await send({ to: B, event: "payment_confirmed", link: lb, title: { en: "Payment confirmed", hi: "भुगतान पक्का हुआ" }, body: { en: `Your payment for ${item} is confirmed. Order ${o.id} has gone to the artisan.`, hi: `${item} का भुगतान पक्का हुआ। ऑर्डर ${o.id} कारीगर को भेज दिया गया।` } });
      break;
    case "awaiting_acceptance":
      await send({ to: A, event: "new_order", link: la, title: { en: "New order received", hi: "नया ऑर्डर मिला" }, body: { en: `${item} × ${o.items[0]?.quantity}. Accept or reject within ${o.policy.acceptWithinHours} hours.`, hi: `${item} × ${o.items[0]?.quantity}। ${o.policy.acceptWithinHours} घंटे में स्वीकार या अस्वीकार कीजिए।` } });
      break;
    case "accepted":
      await send({ to: B, event: "order_accepted", link: lb, title: { en: "Artisan accepted your order", hi: "कारीगर ने ऑर्डर स्वीकार किया" }, body: { en: `Promised dispatch date: ${o.dispatchBy?.slice(0, 10)}.`, hi: `भेजने की वादा की गई तारीख़: ${o.dispatchBy?.slice(0, 10)}।` } });
      break;
    case "rejected":
      await send({ to: B, event: "order_rejected", link: lb, title: { en: "Artisan could not accept your order", hi: "कारीगर ऑर्डर स्वीकार नहीं कर सका" }, body: { en: `Reason: ${o.rejection?.reason ?? "not given"}. Any payment recorded will be refunded.`, hi: `कारण: ${o.rejection?.reason ?? "नहीं बताया"}। दिया गया भुगतान वापस होगा।` } });
      break;
    case "preparing":
      await send({ to: B, event: "preparing", link: lb, title: { en: "Your product is being prepared", hi: "आपका सामान तैयार हो रहा है" }, body: { en: `The artisan has started preparing ${item}.`, hi: `कारीगर ने ${item} तैयार करना शुरू किया।` } });
      break;
    case "pickup_scheduled":
      await send({ to: B, event: "shipment_booked", link: lb, title: { en: "Shipment booked", hi: "शिपमेंट बुक हुआ" }, body: { en: "A courier pickup has been arranged. Tracking details are on your order.", hi: "कूरियर पिकअप तय हो गया। ट्रैकिंग की जानकारी ऑर्डर पर है।" } });
      break;
    case "shipped":
      await send({ to: B, event: "dispatched", link: lb, title: { en: "Your order has been dispatched", hi: "आपका ऑर्डर भेज दिया गया" }, body: { en: `${item} is on its way. Track it from your order page.`, hi: `${item} रास्ते में है। ऑर्डर पेज पर ट्रैक कीजिए।` } });
      break;
    case "out_for_delivery":
      await send({ to: B, event: "out_for_delivery", link: lb, title: { en: "Out for delivery", hi: "डिलीवरी के लिए निकला" }, body: { en: "Your parcel is out for delivery today.", hi: "आपका पार्सल आज डिलीवरी के लिए निकला है।" } });
      break;
    case "delivered":
      await send({ to: B, event: "delivered", link: lb, title: { en: "Delivered", hi: "डिलीवर हो गया" }, body: { en: `The courier reports ${item} as delivered. Please confirm receipt, or report a problem within ${o.policy.disputeWindowDays} days.`, hi: `कूरियर के अनुसार ${item} पहुँच गया। रसीद की पुष्टि कीजिए या ${o.policy.disputeWindowDays} दिन में समस्या बताइए।` } });
      await send({ to: A, event: "order_delivered", link: la, title: { en: "Order delivered", hi: "ऑर्डर पहुँच गया" }, body: { en: `${item} was delivered to the buyer.`, hi: `${item} ख़रीदार तक पहुँच गया।` } });
      break;
    case "delivery_failed":
      await send({ to: B, event: "shipment_exception", link: lb, title: { en: "There is a problem with your delivery", hi: "आपकी डिलीवरी में दिक़्क़त है" }, body: { en: "The courier reported an exception. You can raise a complaint from the order page.", hi: "कूरियर ने दिक़्क़त बताई है। ऑर्डर पेज से शिकायत दर्ज कर सकते हैं।" } });
      await send({ to: OPS, event: "shipment_exception", link: links.admin(o.id), title: { en: "Shipment exception", hi: "शिपमेंट में दिक़्क़त" }, body: { en: `Order ${o.id}: courier exception or lost parcel.`, hi: `ऑर्डर ${o.id}: कूरियर में दिक़्क़त या पार्सल गुम।` } });
      break;
    case "cancellation_requested":
      await send({ to: A, event: "cancel_requested", link: la, title: { en: "Buyer asked to cancel", hi: "ख़रीदार ने रद्द करने को कहा" }, body: { en: `Order ${o.id}. Please approve or decline within ${o.policy.cancelResponseHours} hours; if you do not, it is approved automatically.`, hi: `ऑर्डर ${o.id}। ${o.policy.cancelResponseHours} घंटे में मंज़ूर या अस्वीकार कीजिए, नहीं तो अपने-आप मंज़ूर हो जाएगा।` } });
      await send({ to: B, event: "cancel_requested_ack", link: lb, title: { en: "Cancellation requested", hi: "रद्द करने का अनुरोध गया" }, body: { en: "Your request has gone to the artisan.", hi: "आपका अनुरोध कारीगर को भेज दिया गया।" } });
      break;
    case "cancelled":
      if (from === "cancellation_requested" || o.cancelReason || actor.role !== "buyer") {
        await send({ to: B, event: "order_cancelled", link: lb, title: { en: "Order cancelled", hi: "ऑर्डर रद्द" }, body: { en: `Order ${o.id} was cancelled${by}.${o.cancelReason ? " Reason: " + o.cancelReason : ""}`, hi: `ऑर्डर ${o.id} रद्द हुआ।${o.cancelReason ? " कारण: " + o.cancelReason : ""}` } });
      }
      if (actor.role !== "artisan") await send({ to: A, event: "order_cancelled", link: la, title: { en: "Order cancelled", hi: "ऑर्डर रद्द" }, body: { en: `Order ${o.id} was cancelled${by}. Do not dispatch it.`, hi: `ऑर्डर ${o.id} रद्द हुआ। इसे न भेजें।` } });
      break;
    case "refund_initiated":
      await send({ to: B, event: "refund_initiated", link: lb, title: { en: "Refund initiated", hi: "वापसी शुरू हुई" }, body: { en: "We have started your refund. You can follow it on the order page.", hi: "आपकी वापसी शुरू हो गई। ऑर्डर पेज पर देख सकते हैं।" } });
      await send({ to: A, event: "refund_initiated", link: la, title: { en: "Refund started for an order", hi: "एक ऑर्डर की वापसी शुरू" }, body: { en: `Order ${o.id}. If this was a direct UPI payment, you need to send the refund and record the reference.`, hi: `ऑर्डर ${o.id}। सीधा UPI भुगतान था तो आपको वापसी भेजकर रेफ़रेंस दर्ज करना होगा।` } });
      break;
    case "refunded":
      await send({ to: B, event: "refund_completed", link: lb, title: { en: "Refund completed", hi: "वापसी पूरी हुई" }, body: { en: "Your refund has been completed. It can take a few days to show in your account.", hi: "आपकी वापसी पूरी हुई। खाते में दिखने में कुछ दिन लग सकते हैं।" } });
      break;
    case "completed":
      await send({ to: A, event: "order_completed", link: la, title: { en: "Order completed", hi: "ऑर्डर पूरा हुआ" }, body: { en: `Order ${o.id} is complete.`, hi: `ऑर्डर ${o.id} पूरा हुआ।` } });
      break;
    default:
  }
}

export const buyerOwns = (o: Order, buyerId: string): void => {
  // 404, not 403: other people's order ids must not be probe-able.
  if (o.buyerId !== buyerId) throw new CommerceError("not_found", 404);
};
export const artisanOwns = (o: Order, artisanId: string): void => {
  if (o.artisanId !== artisanId) throw new CommerceError("not_found", 404);
};
