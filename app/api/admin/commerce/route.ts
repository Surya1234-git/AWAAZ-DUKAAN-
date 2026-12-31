import { deps } from "@/lib/commerce/wiring";
import { adminAuth, handle, json, limit, readJson } from "@/lib/commerce/http";
import { adminDetail, orderRow } from "@/lib/commerce/views";
import { adminCancelOrder, respondCancellation } from "@/lib/commerce/orders";
import { adminRequest, assign, addMessage, closeComplaint, complaintView, listComplaintsFor, OPEN_STATUSES, proposeResolution, STATUS_LABEL } from "@/lib/commerce/complaints";
import { adminCourierOutcome } from "@/lib/commerce/shipping";
import { initiateRefund, recordManualRefund, retryRefund } from "@/lib/commerce/refunds";
import { runSweeps } from "@/lib/commerce/sweeps";
import { recordSettlementRelease } from "@/lib/commerce/settlements";
import { appendAudit, adminSubject, listAudit, verifyChain } from "@/lib/commerce/audit";
import { listNotifications } from "@/lib/commerce/notify";
import { CATEGORIES } from "@/lib/commerce/complaintConfig";
import { gatewayConfigured } from "@/lib/commerce/providers";
import { availableCouriers } from "@/lib/commerce/couriers";
import { isDbId } from "@/lib/commerce/db";
import { CommerceError } from "@/lib/commerce/util";
import type { Complaint, Order, Payment, Refund, Settlement } from "@/lib/commerce/types";

// One endpoint for the whole operations desk. Admin key required. Nothing here can delete orders, payments or complaints.
export const GET = (req: Request) =>
  handle(async () => {
    await limit(req, "admin-commerce", 240, 60_000); // slows down guessing of the admin key
    adminAuth(req);
    const d = deps();
    const u = new URL(req.url).searchParams;
    const view = u.get("view") ?? "overview";
    const id = u.get("id") ?? "";
    if (id && !isDbId(id)) throw new CommerceError("not_found", 404);

    if (view === "order") {
      const o = await d.db.get<Order>("orders", id);
      if (!o) throw new CommerceError("not_found", 404);
      const chain = await listAudit(d.db, id);
      return json({ ...(await adminDetail(d, o)), audit: chain, auditVerified: verifyChain(chain) });
    }
    if (view === "complaint") {
      const c = await d.db.get<Complaint>("complaints", id);
      if (!c) throw new CommerceError("not_found", 404);
      const chain = await listAudit(d.db, id);
      return json({ ...(await complaintView(d, { role: "admin", name: "admin" }, id)), audit: chain, auditVerified: verifyChain(chain) });
    }
    if (view === "notifications") return json({ notifications: await listNotifications(d.db, { type: "admin", id: "ops" }, 100) });
    if (view === "audit") {
      const chain = await listAudit(d.db, u.get("subject") ?? adminSubject());
      return json({ audit: chain, verified: verifyChain(chain) });
    }

    const orders = await d.db.list<Order>("orders", {}, { limit: 1000 });
    if (view === "orders") {
      const q = (u.get("q") ?? "").trim().toUpperCase();
      const f = (k: "artisanId" | "buyerId" | "paymentStatus" | "status") => u.get(k) ?? "";
      const rows = orders.filter((o) => (!q || o.id.includes(q)) && (!f("artisanId") || o.artisanId === f("artisanId")) && (!f("buyerId") || o.buyerId === f("buyerId")) && (!f("paymentStatus") || o.paymentStatus === f("paymentStatus")) && (!f("status") || o.status === f("status")) && (u.get("delayed") !== "1" || o.delayed));
      return json({ orders: await Promise.all(rows.slice(0, 200).map(async (o) => ({ ...(await orderRow(d, o)), buyerId: o.buyerId }))) });
    }
    if (view === "complaints") {
      const list = await listComplaintsFor(d, { role: "admin" });
      const st = u.get("status");
      return json({ complaints: list.filter((c) => !st || c.status === st).map((c) => ({ id: c.id, orderId: c.orderId, artisanId: c.artisanId, buyerId: c.buyerId, category: c.category, categoryLabel: CATEGORIES[c.category].en, summary: c.summary, status: c.status, statusLabel: STATUS_LABEL[c.status].en, assignedTo: c.assignedTo, amountPaise: c.amountPaise, createdAt: c.createdAt })) });
    }
    if (view === "payments") {
      const [payments, refunds, settlements] = await Promise.all([d.db.list<Payment>("payments", {}, { limit: 500 }), d.db.list<Refund>("refunds", {}, { limit: 500 }), d.db.list<Settlement>("settlements", {}, { limit: 500 })]);
      return json({ payments: payments.map((p) => ({ id: p.id, orderId: p.orderId, method: p.method, status: p.status, amountPaise: p.amountPaise, verification: p.verification, gatewayPaymentId: p.gatewayPaymentId, paidAt: p.paidAt, failureReason: p.failureReason })), refunds, settlements });
    }
    if (view === "shipments") {
      const rows = (await Promise.all(orders.filter((o) => o.shipmentId).map((o) => orderRow(d, o)))).filter((r) => r);
      return json({ shipments: rows });
    }
    if (view === "artisans" || view === "buyers") {
      const key = view === "artisans" ? "artisanId" : "buyerId";
      const by = new Map<string, { id: string; orders: number; delayed: number; cancelled: number; complaints: number; totalPaise: number }>();
      for (const o of orders) {
        const k = o[key];
        const r = by.get(k) ?? { id: k, orders: 0, delayed: 0, cancelled: 0, complaints: 0, totalPaise: 0 };
        r.orders++; r.totalPaise += o.amounts.total; if (o.delayed) r.delayed++; if (["cancelled", "rejected", "refunded"].includes(o.status)) r.cancelled++;
        by.set(k, r);
      }
      for (const c of await d.db.list<Complaint>("complaints", {}, { limit: 1000 })) {
        const k = key === "artisanId" ? c.artisanId : c.buyerId;
        if (k && by.has(k)) by.get(k)!.complaints++;
      }
      return json({ rows: [...by.values()].sort((a, b) => b.complaints - a.complaints || b.orders - a.orders) });
    }

    // overview
    const complaints = await d.db.list<Complaint>("complaints", {}, { limit: 1000 });
    const refunds = await d.db.list<Refund>("refunds", {}, { limit: 1000 });
    const n = (...s: string[]) => orders.filter((o) => s.includes(o.status)).length;
    return json({
      config: { gateway: gatewayConfigured(), couriers: availableCouriers(), db: d.db.kind },
      overview: {
        totalOrders: orders.length,
        paymentsReceivedPaise: orders.filter((o) => ["paid", "partially_refunded"].includes(o.paymentStatus) || ["refund_requested", "refund_processing", "refunded"].includes(o.paymentStatus)).reduce((s, o) => s + o.amounts.total, 0),
        awaitingAcceptance: n("awaiting_acceptance"),
        notDispatched: orders.filter((o) => ["accepted", "preparing", "ready_for_pickup", "pickup_scheduled"].includes(o.status)).length,
        delayed: orders.filter((o) => o.delayed).length,
        inTransit: n("shipped", "in_transit", "out_for_delivery"),
        delivered: n("delivered", "completed"),
        cancelled: n("cancelled", "rejected", "refunded"),
        refundsPending: refunds.filter((r) => r.status === "requested" || r.status === "processing" || r.status === "failed").length,
        refundsFailed: refunds.filter((r) => r.status === "failed").length,
        openComplaints: complaints.filter((c) => OPEN_STATUSES.includes(c.status)).length,
        escalatedComplaints: complaints.filter((c) => c.status === "escalated_admin").length,
        resolvedComplaints: complaints.filter((c) => ["resolved", "rejected", "closed"].includes(c.status)).length,
      },
    });
  });

export const POST = (req: Request) =>
  handle(async () => {
    await limit(req, "admin-commerce", 240, 60_000);
    const admin = adminAuth(req);
    const b = await readJson(req);
    const d = deps();
    const id = String(b.id ?? "");
    if (id && !isDbId(id)) throw new CommerceError("not_found", 404);
    const act = String(b.action ?? "");
    await appendAudit(d.db, adminSubject(), admin, "admin.action", { action: act, target: id || undefined }).catch(() => {});
    switch (act) {
      case "run_sweeps": return json({ report: await runSweeps(d) });
      case "assign": return json({ assignedTo: (await assign(d, admin, id, String(b.to ?? ""))).assignedTo });
      case "request": return json({ status: (await adminRequest(d, admin, id, b.kind as "buyer_evidence" | "artisan_clarification" | "escalate", String(b.message ?? ""))).status });
      case "note": await addMessage(d, admin, id, String(b.body ?? ""), "internal"); return json({ ok: true });
      case "message": await addMessage(d, admin, id, String(b.body ?? ""), "all"); return json({ ok: true });
      case "propose_resolution": {
        const r = await proposeResolution(d, admin, id, { type: b.type as never, refundRupees: b.refundRupees === undefined || b.refundRupees === "" ? undefined : Number(b.refundRupees), explanation: String(b.explanation ?? ""), final: b.final === true });
        return json({ resolutionId: r.id, status: r.status });
      }
      case "close": return json({ status: (await closeComplaint(d, admin, id, String(b.reason ?? ""))).status });
      case "cancel_order": return json({ status: (await adminCancelOrder(d, admin, id, String(b.reason ?? ""))).status });
      case "cancel_decision": return json({ status: (await respondCancellation(d, admin, id, b.approve === true, String(b.note ?? ""))).status });
      case "courier_outcome": return json({ status: (await adminCourierOutcome(d, admin, id, b.outcome === "lost" ? "lost" : "delivered", String(b.note ?? ""))).status });
      case "refund": {
        const r = await initiateRefund(d, id, { amountPaise: b.amountRupees ? Math.round(Number(b.amountRupees) * 100) : undefined, reason: String(b.reason ?? "Refund approved by support"), source: "admin", by: admin, approvedBy: admin.name });
        return json({ refundId: r.id, status: r.status });
      }
      case "retry_refund": return json({ status: (await retryRefund(d, String(b.refundId ?? ""), admin)).status });
      case "record_refund": return json({ status: (await recordManualRefund(d, String(b.refundId ?? ""), admin, String(b.utr ?? ""))).status });
      case "release_settlement": return json({ status: (await recordSettlementRelease(d, admin.name, id, String(b.reference ?? ""))).status });
      default: throw new CommerceError("unknown_action", 400);
    }
  });
