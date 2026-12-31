import { appendAudit } from "./audit.ts";
import { CATEGORIES, isCategory, SELLER_HIDDEN_KINDS } from "./complaintConfig.ts";
import { mutate, type Op } from "./db.ts";
import { adviceFor } from "./escalation.ts";
import { processUpload, scan } from "./files.ts";
import { formatInr, rupeesToPaise } from "./money.ts";
import { notify, OPS } from "./notify.ts";
import { annotate, links, transition, type Deps } from "./orderCore.ts";
import { initiateRefund, refundable } from "./refunds.ts";
import { syncSettlement } from "./settlements.ts";
import { DISPATCH_PENDING } from "./states.ts";
import type { ActorRef, AutoReview, Complaint, ComplaintCategory, ComplaintMessage, ComplaintStatus, Evidence, EvidenceKind, Order, Refund, Resolution, ResolutionType, Shipment, TrackingEvent } from "./types.ts";
import { addHours, clean, CommerceError, fail, nowIso, rid } from "./util.ts";

const NEXT: Record<ComplaintStatus, ComplaintStatus[]> = {
  open: ["waiting_artisan", "under_review", "escalated_admin", "rejected", "closed"],
  under_review: ["waiting_artisan", "waiting_buyer", "escalated_admin", "resolution_proposed", "resolved", "rejected", "closed"],
  waiting_artisan: ["under_review", "escalated_admin", "resolution_proposed", "resolved", "rejected", "closed"],
  waiting_buyer: ["under_review", "escalated_admin", "rejected", "closed", "resolution_proposed"],
  escalated_admin: ["under_review", "waiting_artisan", "waiting_buyer", "resolution_proposed", "resolved", "rejected", "closed"],
  resolution_proposed: ["resolved", "under_review", "rejected", "escalated_admin"],
  resolved: ["reopened", "closed"],
  rejected: ["reopened", "closed"],
  closed: ["reopened"],
  reopened: ["under_review", "waiting_artisan", "waiting_buyer", "escalated_admin", "resolution_proposed", "resolved", "rejected", "closed"],
};
export const OPEN_STATUSES: ComplaintStatus[] = ["open", "under_review", "waiting_artisan", "waiting_buyer", "escalated_admin", "resolution_proposed", "reopened"];
import { COMPLAINT_STATUS_LABEL } from "./labels.ts";
export const STATUS_LABEL = COMPLAINT_STATUS_LABEL;

/* ------------------------------ eligibility and automatic review ------------------------------ */
export function eligibility(c: { category: ComplaintCategory; order: Order | null; shipment: Shipment | null; refunds: Refund[]; now: string }): { ok: true } | { ok: false; reason: string } {
  const { category, order, shipment, now } = c;
  const def = CATEGORIES[category];
  if (def.needsOrder && !order) return { ok: false, reason: "Choose the order this is about." };
  if (!order) return { ok: true };
  const t = Date.parse(now);
  switch (category) {
    case "not_dispatched": {
      const overdue = order.delayed || (order.dispatchBy && Date.parse(order.dispatchBy) < t) || (order.status === "awaiting_acceptance" && Date.parse(order.acceptBy) < t);
      if (!DISPATCH_PENDING.includes(order.status) && order.status !== "awaiting_acceptance") return { ok: false, reason: "This order has already been dispatched or closed." };
      if (!overdue) return { ok: false, reason: `The artisan still has time. The promised dispatch date is ${order.dispatchBy?.slice(0, 10) ?? "not set yet"}. You can complain if it passes, or cancel the order.` };
      return { ok: true };
    }
    case "not_delivered": {
      if (!["shipped", "in_transit", "out_for_delivery", "delivery_failed", "delivered", "completed"].includes(order.status)) return { ok: false, reason: "This order has not been shipped yet. If the dispatch date has passed, use “Order not dispatched”." };
      if (["shipped", "in_transit", "out_for_delivery"].includes(order.status)) {
        const due = shipment?.expectedDelivery ? Date.parse(shipment.expectedDelivery) : Date.parse(order.updatedAt) + 10 * 86_400_000;
        if (due > t) return { ok: false, reason: `It is still on its way. Expected by ${new Date(due).toISOString().slice(0, 10)}. You can complain after that date.` };
      }
      return { ok: true };
    }
    case "wrong_product": case "damaged_product": case "not_as_described": {
      if (!["delivered", "completed", "dispute_opened"].includes(order.status)) return { ok: false, reason: "You can report this once the order is delivered." };
      const from = Date.parse(order.deliveredAt ?? order.updatedAt);
      if (t - from > order.policy.disputeWindowDays * 86_400_000) return { ok: false, reason: `Problems with a delivered item must be reported within ${order.policy.disputeWindowDays} days of delivery.` };
      return { ok: true };
    }
    case "refund_not_received":
      return c.refunds.length ? { ok: true } : { ok: false, reason: "No refund has been started for this order." };
    default:
      return { ok: true };
  }
}

export async function buildAutoReview(d: Deps, order: Order | null): Promise<AutoReview> {
  const at = nowIso();
  if (!order) return { at, trackingEvents: 0, delayed: false, findings: [{ code: "no_order", en: "Not linked to an order. Reviewed from the details the buyer provided." }] };
  const shipment = (await d.db.list<Shipment>("shipments", { orderId: order.id }, { limit: 1 }))[0] ?? null;
  const events = await d.db.list<TrackingEvent>("tracking_events", { orderId: order.id }, { limit: 500 });
  const last = events.map((e) => e.occurredAt).sort().pop();
  const findings: AutoReview["findings"] = [];
  const over = order.dispatchBy ? Math.floor((Date.now() - Date.parse(order.dispatchBy)) / 86_400_000) : undefined;
  findings.push({ code: "order_status", en: `Order status is “${order.status.replace(/_/g, " ")}”, payment “${order.paymentStatus.replace(/_/g, " ")}”.` });
  if (order.dispatchBy && DISPATCH_PENDING.includes(order.status)) findings.push({ code: "dispatch", en: over !== undefined && over > 0 ? `Promised dispatch date ${order.dispatchBy.slice(0, 10)} passed ${over} day(s) ago and no shipment has been recorded.` : `Promised dispatch date is ${order.dispatchBy.slice(0, 10)}.` });
  if (shipment) findings.push({ code: "shipment", en: `${shipment.courierName} AWB ${shipment.awb} (${shipment.mode === "api" ? "courier-verified tracking" : "seller-reported tracking"}), status ${shipment.status}.` });
  else if (!["pending_payment", "awaiting_acceptance"].includes(order.status)) findings.push({ code: "no_shipment", en: "No shipment is recorded for this order." });
  if (order.deliveryEvidence) findings.push({ code: "delivery_evidence", en: `Delivery recorded from ${order.deliveryEvidence.source.replace("_", " ")} on ${order.deliveryEvidence.at.slice(0, 10)}.` });
  findings.push({ code: "events", en: `${events.length} tracking event(s) on record${last ? `, latest ${last.slice(0, 10)}` : ""}.` });
  return { at, orderStatus: order.status, paymentStatus: order.paymentStatus, shipmentStatus: shipment?.status, trackingEvents: events.length, lastTrackingAt: last, delayed: order.delayed, daysPastDispatchBy: over && over > 0 ? over : undefined, findings };
}

/* ------------------------------ create ------------------------------ */
export type ComplaintInput = {
  orderId?: string; category: unknown; summary: unknown; details: unknown; incidentDate: unknown; amountRupees?: unknown;
  desiredResolution: unknown; answers?: unknown; transactionRef?: unknown;
};

export async function createComplaint(d: Deps, buyerId: string, input: ComplaintInput): Promise<Complaint> {
  if (!isCategory(input.category)) fail("invalid_category", 400);
  const category = input.category as ComplaintCategory;
  const def = CATEGORIES[category];
  const summary = clean(input.summary, 120);
  const details = clean(input.details, 3000);
  if (summary.length < 5) fail("summary_required", 400, "Add a short summary (at least a few words).");
  if (details.length < 15) fail("details_required", 400, "Please explain what happened in a little more detail.");
  const incident = clean(input.incidentDate, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(incident) || Date.parse(incident) > Date.now() + 86_400_000) fail("invalid_date", 400, "Enter the date this happened.");
  const desired = ["refund", "replacement", "reshipment", "other"].includes(String(input.desiredResolution)) ? (input.desiredResolution as Complaint["desiredResolution"]) : "other";
  const rupees = Number(input.amountRupees ?? 0);
  if (!Number.isFinite(rupees) || rupees < 0 || rupees > 1_000_000) fail("invalid_amount", 400);

  let order: Order | null = null;
  if (input.orderId) {
    order = await d.db.get<Order>("orders", clean(input.orderId, 40)).catch(() => null);
    if (!order || order.buyerId !== buyerId) throw new CommerceError("not_found", 404, "Order not found.");
  }
  const shipment = order ? (await d.db.list<Shipment>("shipments", { orderId: order.id }, { limit: 1 }))[0] ?? null : null;
  const refunds = order ? await d.db.list<Refund>("refunds", { orderId: order.id }) : [];
  const el = eligibility({ category, order, shipment, refunds, now: nowIso() });
  if (!el.ok) fail("not_eligible", 409, el.reason);

  if (order) {
    const mine = await d.db.list<Complaint>("complaints", { orderId: order.id });
    const dup = mine.find((c) => c.category === category && OPEN_STATUSES.includes(c.status));
    if (dup) throw new CommerceError("duplicate_complaint", 409, `You already have an open complaint of this type for this order (${dup.id}).`);
    if (mine.length >= d.policy.maxOpenComplaintsPerOrder) fail("complaint_limit", 409, "This order already has the maximum number of complaints. Please add to an existing one.");
  }

  const answers: Record<string, string> = {};
  const raw = (input.answers && typeof input.answers === "object" ? input.answers : {}) as Record<string, unknown>;
  for (const q of def.questions) {
    const v = clean(raw[q.id], 300);
    if (q.required && !v) fail("answer_required", 400, `Please answer: ${q.en}`);
    if (v) answers[q.id] = v;
  }
  const route = category === "suspected_fraud" ? "admin_priority" : def.toSeller && order ? "artisan" : "admin";
  const at = nowIso();
  const autoReview = await buildAutoReview(d, order);
  const id = rid("CMP", 5);
  const complaint: Complaint = {
    id, version: 1, createdAt: at, updatedAt: at, orderId: order?.id, buyerId, artisanId: order?.artisanId, category, summary, details, incidentDate: incident,
    amountPaise: rupeesToPaise(rupees), desiredResolution: desired, answers, transactionRef: clean(input.transactionRef, 60) || answers.utr || undefined,
    status: "open", autoReview, reopenedCount: 0, statusSeq: 1,
  };
  const msg = (body: string, kind: ComplaintMessage["kind"] = "status"): Op => ({ kind: "insert", coll: "complaint_messages", doc: sysMsg(id, body, kind) });
  await d.db.batch([{ kind: "insert", coll: "complaints", doc: complaint }, msg("Open: complaint submitted by the buyer.")]);
  await appendAudit(d.db, id, { role: "buyer", id: buyerId }, "complaint.created", { category, orderId: order?.id }).catch(() => {});

  // Effects on the order: a delivered order moves to "dispute opened"; every order counts the open complaint.
  if (order) {
    await annotate(d, order.id, { role: "system", name: "system" }, `Complaint ${id} opened (${category.replace(/_/g, " ")})`, (o) => ({ openComplaints: o.openComplaints + 1 }));
    if (order.status === "delivered") await transition(d, order.id, "dispute_opened", { role: "system", name: "system" }, { note: `Complaint ${id}`, silent: true }).catch(() => {});
    await syncSettlement(d, (await d.db.get<Order>("orders", order.id))!).catch(() => {});
  }
  await notify(d.db, { to: { type: "buyer", id: buyerId }, event: "complaint_received", complaintId: id, link: `/complaints/${id}`, title: { en: "Complaint received", hi: "शिकायत मिल गई" }, body: { en: `Your complaint ${id} has been recorded. We will keep you updated.`, hi: `आपकी शिकायत ${id} दर्ज हो गई। हम आपको जानकारी देते रहेंगे।` } });
  await notify(d.db, { to: OPS, event: "new_complaint", complaintId: id, link: `/admin/commerce?complaint=${id}`, title: { en: route === "admin_priority" ? "New complaint (suspected fraud)" : "New complaint", hi: "नई शिकायत" }, body: { en: `${id}: ${CATEGORIES[category].en}${order ? " · order " + order.id : ""}`, hi: `${id}: ${CATEGORIES[category].hi}` } });
  await repeatedComplaintCheck(d, order?.artisanId);

  if (route === "artisan") await setStatus(d, id, "waiting_artisan", { role: "system", name: "system" }, `Sent to the artisan. A response is due by ${addHours(at, d.policy.artisanResponseHours).slice(0, 10)}.`, { artisanDueBy: addHours(at, d.policy.artisanResponseHours) });
  else if (route === "admin_priority") await setStatus(d, id, "escalated_admin", { role: "system", name: "system" }, "Suspected fraud reports go straight to our review team.");
  else await setStatus(d, id, "under_review", { role: "system", name: "system" }, "Sent to our review team.");
  if (route === "artisan" && order) {
    await notify(d.db, { to: { type: "artisan", id: order.artisanId }, event: "complaint_against_you", complaintId: id, orderId: order.id, link: `/complaints/${id}`, title: { en: "A buyer raised a complaint", hi: "ख़रीदार ने शिकायत दर्ज की" }, body: { en: `${CATEGORIES[category].en} on order ${order.id}. Please respond by ${addHours(at, d.policy.artisanResponseHours).slice(0, 10)} and add any proof (dispatch receipt, photos).`, hi: `ऑर्डर ${order.id}: ${CATEGORIES[category].hi}। कृपया ${addHours(at, d.policy.artisanResponseHours).slice(0, 10)} तक जवाब दें और सबूत (रसीद, फ़ोटो) जोड़ें।` } });
  }
  return (await d.db.get<Complaint>("complaints", id))!;
}

const sysMsg = (complaintId: string, body: string, kind: ComplaintMessage["kind"] = "system", role: ActorRef["role"] = "system", authorName?: string): ComplaintMessage =>
  ({ id: rid("MSG", 6), version: 1, createdAt: nowIso(), complaintId, authorRole: role, authorName, body, visibility: "all", kind });

async function repeatedComplaintCheck(d: Deps, artisanId?: string) {
  if (!artisanId) return;
  const since = Date.now() - 30 * 86_400_000;
  const n = (await d.db.list<Complaint>("complaints", { artisanId }, { limit: 200 })).filter((c) => Date.parse(c.createdAt) > since).length;
  if (n >= 3) await notify(d.db, { to: OPS, event: "repeat_complaints", onceKey: artisanId + nowIso().slice(0, 10), link: `/admin/commerce?artisan=${artisanId}`, title: { en: "Repeated complaints about an artisan", hi: "एक कारीगर पर बार-बार शिकायतें" }, body: { en: `${artisanId} has ${n} complaints in the last 30 days.`, hi: `${artisanId} पर 30 दिन में ${n} शिकायतें।` } });
}

/* ------------------------------ status, messages, evidence ------------------------------ */
export async function setStatus(d: Deps, id: string, to: ComplaintStatus, actor: ActorRef, note: string, patch: Partial<Complaint> = {}): Promise<Complaint> {
  let from: ComplaintStatus = "open";
  const { doc } = await mutate<Complaint>(d.db, "complaints", id, (cur) => {
    from = cur.status;
    if (cur.status === to) return { next: { ...cur, ...patch, updatedAt: nowIso() } };
    if (!NEXT[cur.status].includes(to)) throw new CommerceError("illegal_complaint_transition", 409, `Cannot move a complaint from “${cur.status}” to “${to}”.`);
    return { next: { ...cur, ...patch, status: to, statusSeq: cur.statusSeq + 1, updatedAt: nowIso() }, extra: [{ kind: "insert", coll: "complaint_messages", doc: sysMsg(id, `${STATUS_LABEL[to].en}${note ? ": " + note : ""}`, "status", actor.role, actor.name) }] };
  });
  if (from !== to) await appendAudit(d.db, id, actor, `complaint.${to}`, { from, to, note }).catch(() => {});
  return doc;
}

export type Viewer = { role: "buyer" | "artisan" | "admin"; id?: string; name?: string };

async function load(d: Deps, v: Viewer, id: string): Promise<Complaint> {
  const c = await d.db.get<Complaint>("complaints", id).catch(() => null);
  if (!c) throw new CommerceError("not_found", 404);
  if (v.role === "buyer" && c.buyerId !== v.id) throw new CommerceError("not_found", 404);
  if (v.role === "artisan" && (c.artisanId !== v.id || !CATEGORIES[c.category].toSeller)) throw new CommerceError("not_found", 404);
  return c;
}

export async function addMessage(d: Deps, v: Viewer, id: string, bodyRaw: string, visibility: "all" | "internal" = "all"): Promise<ComplaintMessage> {
  const c = await load(d, v, id);
  const body = clean(bodyRaw, 2000);
  if (body.length < 2) fail("message_required", 400);
  if (visibility === "internal" && v.role !== "admin") fail("forbidden", 403);
  if (["closed"].includes(c.status) && v.role !== "admin") fail("complaint_closed", 409, "This complaint is closed. Reopen it if you have new information.");
  const m: ComplaintMessage = { id: rid("MSG", 6), version: 1, createdAt: nowIso(), complaintId: id, authorRole: v.role, authorId: v.id, authorName: v.name, body, visibility, kind: "message" };
  await d.db.insertIfAbsent("complaint_messages", m);
  const actor: ActorRef = { role: v.role, id: v.id, name: v.name };
  if (visibility === "all") {
    if (v.role === "artisan" && c.status === "waiting_artisan") await setStatus(d, id, "under_review", actor, "The artisan responded.");
    if (v.role === "buyer" && c.status === "waiting_buyer") await setStatus(d, id, "under_review", actor, "The buyer added information.");
    const to = (r: "buyer" | "artisan" | "admin") => (r === "buyer" ? { type: "buyer" as const, id: c.buyerId } : r === "artisan" ? { type: "artisan" as const, id: c.artisanId ?? "" } : OPS);
    const targets = (["buyer", "artisan", "admin"] as const).filter((r) => r !== v.role && (r !== "artisan" || (c.artisanId && CATEGORIES[c.category].toSeller)));
    for (const r of targets) {
      await notify(d.db, { to: to(r), event: "complaint_message", complaintId: id, link: r === "admin" ? `/admin/commerce?complaint=${id}` : `/complaints/${id}`, title: { en: "New message on a complaint", hi: "शिकायत पर नया संदेश" }, body: { en: `${id}: a new message from the ${v.role === "admin" ? "Awaaz Dukaan team" : v.role}.`, hi: `${id}: ${v.role === "admin" ? "आवाज़ दुकान टीम" : v.role} का नया संदेश।` } });
    }
  }
  return m;
}

export async function addEvidence(d: Deps, v: Viewer, id: string, kindRaw: string, fileName: string, bytes: Uint8Array): Promise<Evidence> {
  const c = await load(d, v, id);
  if (!OPEN_STATUSES.includes(c.status) && v.role !== "admin") fail("complaint_closed", 409, "This complaint is no longer open for new evidence.");
  const kinds = new Set<string>(["payment_receipt", "transaction_reference", "product_photo", "package_photo", "courier_screenshot", "communication", "dispatch_proof", "other"]);
  let kind = (kinds.has(kindRaw) ? kindRaw : "other") as EvidenceKind;
  if (v.role === "artisan" && !["dispatch_proof", "package_photo", "courier_screenshot", "communication", "product_photo", "other"].includes(kind)) kind = "other";
  const existing = await d.db.list<Evidence>("complaint_evidence", { complaintId: id });
  if (existing.length >= 20) fail("too_many_files", 409, "A complaint can hold at most 20 files.");
  const proc = await processUpload(bytes);
  const s = await scan(proc.bytes);
  const ev: Evidence = { id: rid("EVD", 6), version: 1, createdAt: nowIso(), complaintId: id, orderId: c.orderId, uploadedByRole: v.role, uploadedById: v.id, kind, fileName: clean(fileName, 80).replace(/[^\w.\- ()]/g, "_") || "file", mime: proc.mime, size: proc.size, sha256: proc.sha256, scan: s };
  await d.db.putBlob("evidence", ev.id, proc.bytes, proc.mime);
  await d.db.insertIfAbsent("complaint_evidence", ev);
  await appendAudit(d.db, id, { role: v.role, id: v.id, name: v.name }, "evidence.added", { evidenceId: ev.id, kind, sha256: ev.sha256 }).catch(() => {});
  return ev;
}

export const canViewEvidence = (v: Viewer, e: Evidence): boolean =>
  v.role === "admin" || (v.role === "buyer" ? true : !(e.uploadedByRole === "buyer" && SELLER_HIDDEN_KINDS.includes(e.kind)));

export async function getEvidenceFile(d: Deps, v: Viewer, complaintId: string, evidenceId: string) {
  await load(d, v, complaintId);
  const e = await d.db.get<Evidence>("complaint_evidence", evidenceId).catch(() => null);
  if (!e || e.complaintId !== complaintId || !canViewEvidence(v, e)) throw new CommerceError("not_found", 404);
  const blob = await d.db.getBlob("evidence", e.id);
  if (!blob) throw new CommerceError("not_found", 404);
  await appendAudit(d.db, complaintId, { role: v.role, id: v.id, name: v.name }, "evidence.viewed", { evidenceId }).catch(() => {});
  return { evidence: e, ...blob };
}

/* ------------------------------ views ------------------------------ */
export async function complaintView(d: Deps, v: Viewer, id: string) {
  const c = await load(d, v, id);
  const [messages, evidence, resolutions] = await Promise.all([
    d.db.list<ComplaintMessage>("complaint_messages", { complaintId: id }, { oldestFirst: true, limit: 500 }),
    d.db.list<Evidence>("complaint_evidence", { complaintId: id }, { oldestFirst: true }),
    d.db.list<Resolution>("complaint_resolutions", { complaintId: id }, { oldestFirst: true }),
  ]);
  const order = c.orderId ? await d.db.get<Order>("orders", c.orderId) : null;
  const shipment = order ? (await d.db.list<Shipment>("shipments", { orderId: order.id }, { limit: 1 }))[0] ?? null : null;
  const base = {
    complaint: v.role === "artisan" ? { ...c, transactionRef: undefined, amountPaise: c.amountPaise } : c,
    messages: messages.filter((m) => v.role === "admin" || m.visibility === "all"),
    evidence: evidence.filter((e) => canViewEvidence(v, e)).map((e) => ({ id: e.id, kind: e.kind, fileName: e.fileName, mime: e.mime, size: e.size, sha256: e.sha256, uploadedByRole: e.uploadedByRole, createdAt: e.createdAt, scan: e.scan })),
    resolutions,
    order: order ? { id: order.id, status: order.status, paymentStatus: order.paymentStatus, title: order.items[0]?.title_en, totalPaise: order.amounts.total, dispatchBy: order.dispatchBy, delayed: order.delayed } : null,
    shipment: shipment ? { courierName: shipment.courierName, awb: shipment.awb, mode: shipment.mode, status: shipment.status, trackingUrl: shipment.trackingUrl } : null,
    statusLabel: STATUS_LABEL[c.status],
    category: CATEGORIES[c.category],
  };
  if (v.role === "buyer") return { ...base, advice: adviceFor({ category: c.category, complaint: c, order, unauthorisedDebit: c.answers.unauthorised === "yes" ? true : undefined }) };
  return base;
}

export const listComplaintsFor = async (d: Deps, v: Viewer): Promise<Complaint[]> => {
  if (v.role === "buyer") return d.db.list<Complaint>("complaints", { buyerId: v.id! }, { limit: 200 });
  if (v.role === "artisan") return (await d.db.list<Complaint>("complaints", { artisanId: v.id! }, { limit: 200 })).filter((c) => CATEGORIES[c.category].toSeller);
  return d.db.list<Complaint>("complaints", {}, { limit: 500 });
};

/* ------------------------------ admin actions ------------------------------ */
export async function assign(d: Deps, admin: ActorRef, id: string, to: string): Promise<Complaint> {
  const who = clean(to, 60);
  if (!who) fail("assignee_required", 400);
  const { doc } = await mutate<Complaint>(d.db, "complaints", id, (cur) => ({ next: { ...cur, assignedTo: who, updatedAt: nowIso() } }));
  await appendAudit(d.db, id, admin, "complaint.assigned", { to: who }).catch(() => {});
  return doc;
}

export async function adminRequest(d: Deps, admin: ActorRef, id: string, kind: "buyer_evidence" | "artisan_clarification" | "escalate", message: string): Promise<Complaint> {
  const c = await d.db.get<Complaint>("complaints", id);
  if (!c) throw new CommerceError("not_found", 404);
  const text = clean(message, 1000);
  if (text.length < 5 && kind !== "escalate") fail("message_required", 400, "Say what you need.");
  if (kind !== "escalate") await d.db.insertIfAbsent("complaint_messages", { ...sysMsg(id, text, "message", "admin", admin.name), authorId: admin.id });
  if (kind === "buyer_evidence") {
    await setStatus(d, id, "waiting_buyer", admin, "We need more information from the buyer.");
    await notify(d.db, { to: { type: "buyer", id: c.buyerId }, event: "complaint_needs_info", complaintId: id, link: `/complaints/${id}`, title: { en: "We need more information", hi: "हमें और जानकारी चाहिए" }, body: { en: text, hi: text } });
  } else if (kind === "artisan_clarification") {
    if (!c.artisanId || !CATEGORIES[c.category].toSeller) fail("not_applicable", 409, "This complaint is not shared with the artisan.");
    await setStatus(d, id, "waiting_artisan", admin, "We asked the artisan for clarification.", { artisanDueBy: addHours(nowIso(), d.policy.artisanResponseHours) });
    await notify(d.db, { to: { type: "artisan", id: c.artisanId! }, event: "admin_clarification", complaintId: id, link: `/complaints/${id}`, title: { en: "Support needs your clarification", hi: "सपोर्ट को आपका स्पष्टीकरण चाहिए" }, body: { en: text, hi: text } });
  } else await setStatus(d, id, "escalated_admin", admin, text || "Escalated for senior review.");
  return (await d.db.get<Complaint>("complaints", id))!;
}

export async function proposeResolution(d: Deps, admin: ActorRef, id: string, input: { type: ResolutionType; refundRupees?: number; explanation: string; final?: boolean }): Promise<Resolution> {
  const c = await d.db.get<Complaint>("complaints", id);
  if (!c) throw new CommerceError("not_found", 404);
  if (!OPEN_STATUSES.includes(c.status)) fail("not_open", 409, "This complaint is not open.");
  const explanation = clean(input.explanation, 2000);
  if (explanation.length < 15) fail("explanation_required", 400, "Explain the decision so both sides can understand it.");
  const types: ResolutionType[] = ["refund", "replacement", "reshipment", "delivery_confirmed", "rejected", "escalation_required"];
  if (!types.includes(input.type)) fail("invalid_type", 400);
  let refundAmountPaise: number | undefined;
  if (input.type === "refund") {
    if (!c.orderId) fail("order_required", 409, "A refund needs an order.");
    const room = await refundable(d, c.orderId!);
    refundAmountPaise = input.refundRupees === undefined ? room : rupeesToPaise(Number(input.refundRupees));
    if (!Number.isInteger(refundAmountPaise) || refundAmountPaise <= 0 || refundAmountPaise > room) fail("refund_amount_invalid", 400, `Refundable amount is ${formatInr(room)}.`);
  }
  const r: Resolution = { id: rid("RSL", 5), version: 1, createdAt: nowIso(), complaintId: id, type: input.type, refundAmountPaise, explanation, proposedBy: admin.name ?? "admin", status: "proposed" };
  await d.db.insertIfAbsent("complaint_resolutions", r);
  await mutate<Complaint>(d.db, "complaints", id, (cur) => ({ next: { ...cur, resolutionId: r.id, updatedAt: nowIso() } }));
  await appendAudit(d.db, id, admin, "resolution.proposed", { resolutionId: r.id, type: r.type, refundAmountPaise, final: Boolean(input.final) }).catch(() => {});
  if (input.final) return executeResolution(d, admin, id, r.id);
  await setStatus(d, id, "resolution_proposed", admin, `${r.type.replace(/_/g, " ")} proposed.`);
  await notifyBoth(d, c, "resolution_proposed", { en: "A resolution is proposed", hi: "समाधान प्रस्तावित" }, { en: `${id}: ${explanation.slice(0, 160)}`, hi: `${id}: समाधान का प्रस्ताव आया है।` });
  return r;
}

async function notifyBoth(d: Deps, c: Complaint, event: string, title: { en: string; hi: string }, body: { en: string; hi: string }) {
  await notify(d.db, { to: { type: "buyer", id: c.buyerId }, event, complaintId: c.id, link: `/complaints/${c.id}`, title, body });
  if (c.artisanId && CATEGORIES[c.category].toSeller) await notify(d.db, { to: { type: "artisan", id: c.artisanId }, event, complaintId: c.id, link: `/complaints/${c.id}`, title, body });
}

export async function respondToResolution(d: Deps, buyerId: string, id: string, accept: boolean, note = ""): Promise<Complaint | Resolution> {
  const c = await load(d, { role: "buyer", id: buyerId }, id);
  if (c.status !== "resolution_proposed" || !c.resolutionId) fail("not_applicable", 409);
  const actor: ActorRef = { role: "buyer", id: buyerId };
  if (accept) return executeResolution(d, actor, id, c.resolutionId!);
  await mutate<Resolution>(d.db, "complaint_resolutions", c.resolutionId!, (cur) => ({ next: { ...cur, status: "declined", decidedAt: nowIso() } }));
  const n = clean(note, 500);
  if (n) await addMessage(d, { role: "buyer", id: buyerId }, id, "I do not accept this resolution: " + n);
  await setStatus(d, id, "under_review", actor, "The buyer did not accept the proposed resolution.");
  await notify(d.db, { to: OPS, event: "resolution_declined", complaintId: id, link: `/admin/commerce?complaint=${id}`, title: { en: "Buyer declined a proposal", hi: "ख़रीदार ने प्रस्ताव अस्वीकार किया" }, body: { en: id, hi: id } });
  return (await d.db.get<Complaint>("complaints", id))!;
}

/** Carries out the decision. For a refund this really starts the refund workflow; for others it records the agreed outcome. */
async function executeResolution(d: Deps, by: ActorRef, id: string, resolutionId: string): Promise<Resolution> {
  const c = (await d.db.get<Complaint>("complaints", id))!;
  const { doc: r, result: already } = await mutate<Resolution, boolean>(d.db, "complaint_resolutions", resolutionId, (cur) => {
    if (cur.executed) return { next: cur, result: true };
    return { next: { ...cur, status: by.role === "admin" ? "final" : "accepted", decidedAt: nowIso(), executed: true }, result: false };
  });
  if (already) return r; // a double click or retry must not run the side effects twice
  const order = c.orderId ? await d.db.get<Order>("orders", c.orderId) : null;
  const sys: ActorRef = { role: "system", name: "system" };
  const adminActor: ActorRef = by.role === "admin" ? by : { role: "admin", name: "resolution (accepted by buyer)" };
  let outcomeStatus: ComplaintStatus = "resolved";
  if (r.type === "rejected" || r.type === "delivery_confirmed") outcomeStatus = "rejected";
  if (r.type === "escalation_required") outcomeStatus = "escalated_admin";

  if (order && r.type === "refund" && r.refundAmountPaise) {
    const fresh = (await d.db.get<Order>("orders", order.id))!;
    if (fresh.status === "dispute_opened") await transition(d, order.id, "dispute_resolved", adminActor, { note: `Complaint ${id}: refund decided`, silent: true });
    else if (["awaiting_acceptance", "accepted", "preparing", "ready_for_pickup", "pickup_scheduled", "shipped", "in_transit", "out_for_delivery", "delivery_failed", "cancellation_requested"].includes(fresh.status)) {
      await transition(d, order.id, "cancelled", adminActor, { note: `Complaint ${id}: refund decided`, patch: () => ({ cancelReason: `Complaint ${id}` }) });
    }
    await initiateRefund(d, order.id, { amountPaise: r.refundAmountPaise, reason: `Complaint ${id}: ${r.explanation.slice(0, 120)}`, source: "complaint", by: adminActor.role === "admin" ? adminActor : sys, approvedBy: adminActor.name });
  } else if (order) {
    const fresh = (await d.db.get<Order>("orders", order.id))!;
    if (fresh.status === "dispute_opened" && r.type !== "escalation_required") await transition(d, order.id, "dispute_resolved", adminActor, { note: `Complaint ${id}: ${r.type.replace(/_/g, " ")}`, silent: true });
  }
  const patch: Partial<Complaint> = { resolvedAt: outcomeStatus === "escalated_admin" ? undefined : nowIso(), ...(r.type === "escalation_required" ? { referral: c.category === "suspected_fraud" || c.answers.unauthorised === "yes" ? ("cyber_police" as const) : ("consumer_helpline" as const) } : {}) };
  await setStatus(d, id, outcomeStatus, by, `${r.type.replace(/_/g, " ")}. ${r.explanation.slice(0, 200)}`, patch);
  await appendAudit(d.db, id, by, "resolution.executed", { resolutionId: r.id, type: r.type, refundAmountPaise: r.refundAmountPaise }).catch(() => {});
  if (order && outcomeStatus !== "escalated_admin") await finishOrderAfterComplaint(d, order.id, sys);
  await notifyBoth(d, c, "complaint_resolved", { en: outcomeStatus === "rejected" ? "Complaint decision" : "Complaint resolved", hi: "शिकायत पर निर्णय" }, { en: `${id}: ${r.explanation.slice(0, 200)}`, hi: `${id}: निर्णय आ गया है। विवरण देखिए।` });
  return r;
}

async function finishOrderAfterComplaint(d: Deps, orderId: string, sys: ActorRef): Promise<void> {
  const o = await annotate(d, orderId, sys, "Complaint closed", (x) => ({ openComplaints: Math.max(0, x.openComplaints - 1) }));
  if (o.openComplaints === 0 && o.status === "dispute_resolved") await transition(d, orderId, "completed", sys, { patch: () => ({ completedAt: nowIso() }), silent: true });
  await syncSettlement(d, (await d.db.get<Order>("orders", orderId))!).catch(() => {});
}

export async function closeComplaint(d: Deps, admin: ActorRef, id: string, reason: string): Promise<Complaint> {
  const r = clean(reason, 300);
  if (r.length < 5) fail("reason_required", 400, "Give a reason for closing.");
  const c = await d.db.get<Complaint>("complaints", id);
  if (!c) throw new CommerceError("not_found", 404);
  const wasOpen = OPEN_STATUSES.includes(c.status);
  const out = await setStatus(d, id, "closed", admin, r, { closedReason: r });
  if (wasOpen && c.orderId) await finishOrderAfterComplaint(d, c.orderId, { role: "system", name: "system" });
  await notifyBoth(d, c, "complaint_closed", { en: "Complaint closed", hi: "शिकायत बंद" }, { en: `${id} was closed: ${r}`, hi: `${id} बंद हुई: ${r}` });
  return out;
}

/** The buyer asks us to look again within the appeal window. A decision is never silently final. */
export async function reopenComplaint(d: Deps, buyerId: string, id: string, reason: string): Promise<Complaint> {
  const c = await load(d, { role: "buyer", id: buyerId }, id);
  if (!["resolved", "rejected", "closed"].includes(c.status)) fail("not_applicable", 409, "Only a decided complaint can be reopened.");
  const since = c.resolvedAt ?? c.updatedAt;
  if (Date.now() - Date.parse(since) > d.policy.appealWindowDays * 86_400_000) fail("appeal_window_over", 409, `A decision can be appealed within ${d.policy.appealWindowDays} days.`);
  if (c.reopenedCount >= 2) fail("reopen_limit", 409, "This complaint has already been reopened twice. You can approach the National Consumer Helpline (1915).");
  const why = clean(reason, 800);
  if (why.length < 10) fail("reason_required", 400, "Tell us what is new or why you disagree.");
  await addMessage(d, { role: "buyer", id: buyerId }, id, "Appeal / reopening request: " + why).catch(() => {});
  const out = await setStatus(d, id, "reopened", { role: "buyer", id: buyerId }, "Reopened by the buyer.", { reopenedCount: c.reopenedCount + 1, resolvedAt: undefined });
  await notify(d.db, { to: OPS, event: "complaint_reopened", complaintId: id, link: `/admin/commerce?complaint=${id}`, title: { en: "Complaint reopened", hi: "शिकायत फिर खुली" }, body: { en: `${id}: ${why.slice(0, 140)}`, hi: id } });
  return out;
}

