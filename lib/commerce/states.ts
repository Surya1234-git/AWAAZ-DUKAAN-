// The order state machine. Every status change in the system goes through canTransition.
import { ORDER_STATUSES, type OrderStatus, type Role } from "./types.ts";
import { CommerceError } from "./util.ts";

type Rules = Partial<Record<OrderStatus, Role[]>>;

const PRE_SHIP_CANCEL_BY_ADMIN: Role[] = ["admin"];

/** from -> (to -> roles allowed to make that change). Anything not listed is illegal. */
const T: Record<OrderStatus, Rules> = {
  pending_payment: { payment_confirmed: ["system"], cancelled: ["buyer", "system", "admin"] },
  payment_confirmed: { awaiting_acceptance: ["system"], cancelled: ["buyer", "system", "admin"] },
  awaiting_acceptance: {
    accepted: ["artisan"],
    rejected: ["artisan"],
    cancellation_requested: ["buyer"],
    cancelled: ["buyer", "system", "admin"],
  },
  accepted: { preparing: ["artisan"], cancellation_requested: ["buyer"], cancelled: ["artisan", "admin", "system"] },
  rejected: { cancelled: ["system"], refund_initiated: ["system"] },
  preparing: { ready_for_pickup: ["artisan"], cancellation_requested: ["buyer"], cancelled: ["artisan", "admin", "system"] },
  ready_for_pickup: {
    pickup_scheduled: ["artisan", "system", "admin"],
    shipped: ["artisan", "courier", "admin"],
    cancellation_requested: ["buyer"],
    cancelled: ["artisan", "admin", "system"],
  },
  pickup_scheduled: {
    shipped: ["artisan", "courier", "system", "admin"],
    ready_for_pickup: ["system", "admin"],
    cancellation_requested: ["buyer"],
    cancelled: PRE_SHIP_CANCEL_BY_ADMIN,
  },
  shipped: {
    in_transit: ["courier", "artisan", "system", "admin"],
    out_for_delivery: ["courier", "artisan", "system", "admin"],
    delivered: ["courier", "buyer", "admin"],
    delivery_failed: ["courier", "system", "admin"],
  },
  in_transit: {
    out_for_delivery: ["courier", "artisan", "system", "admin"],
    delivered: ["courier", "buyer", "admin"],
    delivery_failed: ["courier", "system", "admin"],
  },
  out_for_delivery: {
    in_transit: ["courier", "system"],
    delivered: ["courier", "buyer", "admin"],
    delivery_failed: ["courier", "system", "admin"],
  },
  delivery_failed: {
    in_transit: ["courier", "system", "admin"],
    out_for_delivery: ["courier", "admin"],
    delivered: ["courier", "buyer", "admin"],
    cancelled: ["admin", "system"],
  },
  delivered: { completed: ["buyer", "system"], dispute_opened: ["buyer", "system", "admin"] },
  // Going back to the status before the request is checked separately (see canTransition).
  cancellation_requested: { cancelled: ["artisan", "admin", "system"] },
  cancelled: { refund_initiated: ["system", "admin"] },
  refund_initiated: { refund_processing: ["system", "admin"], refunded: ["system", "admin"], completed: ["system", "admin"] },
  refund_processing: { refunded: ["system", "admin"], completed: ["system", "admin"], refund_initiated: ["system", "admin"] },
  refunded: {},
  dispute_opened: { dispute_resolved: ["admin", "system"] },
  dispute_resolved: { completed: ["admin", "system"], refund_initiated: ["admin", "system"] },
  completed: {},
};

/** Statuses an admin can move an in-flight order out of when a parcel is reported missing. */
const ADMIN_LOSS: OrderStatus[] = ["shipped", "in_transit", "out_for_delivery"];

export function canTransition(from: OrderStatus, to: OrderStatus, actor: Role, ctx: { statusBeforeCancel?: OrderStatus } = {}): boolean {
  if (from === "cancellation_requested" && ctx.statusBeforeCancel && to === ctx.statusBeforeCancel) return actor === "artisan" || actor === "admin";
  if (ADMIN_LOSS.includes(from) && to === "cancelled") return actor === "admin"; // after the parcel is declared lost
  return (T[from]?.[to] ?? []).includes(actor);
}

export function assertTransition(from: OrderStatus, to: OrderStatus, actor: Role, ctx: { statusBeforeCancel?: OrderStatus } = {}): void {
  if (!canTransition(from, to, actor, ctx)) {
    throw new CommerceError("illegal_transition", 409, `A ${actor} cannot move an order from "${from}" to "${to}".`);
  }
}

export const allowedNext = (from: OrderStatus, actor: Role): OrderStatus[] =>
  (Object.keys(T[from] ?? {}) as OrderStatus[]).filter((to) => canTransition(from, to, actor));

/** Orders that can still be cancelled without a shipment being in flight. */
export const PRE_SHIPMENT: OrderStatus[] = ["pending_payment", "payment_confirmed", "awaiting_acceptance", "accepted", "preparing", "ready_for_pickup", "pickup_scheduled"];
export const IN_FLIGHT: OrderStatus[] = ["shipped", "in_transit", "out_for_delivery", "delivery_failed"];
export const TERMINAL: OrderStatus[] = ["completed", "refunded", "cancelled"];
/** Statuses where the artisan should be preparing to dispatch, so a missed dispatch date means "delayed". */
export const DISPATCH_PENDING: OrderStatus[] = ["accepted", "preparing", "ready_for_pickup", "pickup_scheduled"];
export const ACTIVE: OrderStatus[] = ORDER_STATUSES.filter((s) => !["completed", "refunded", "cancelled", "rejected"].includes(s));

/** Forward order of the delivery states, used so a late courier event cannot move an order backwards. */
export const DELIVERY_RANK: Partial<Record<OrderStatus, number>> = { shipped: 1, in_transit: 2, out_for_delivery: 3, delivered: 4 };

export { STATUS_LABEL } from "./labels.ts";
