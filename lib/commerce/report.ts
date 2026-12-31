// "Prepare my complaint report": a PDF the buyer reviews and approves, then downloads and takes to an official channel themselves.
// It is built only from records we hold. Platform records and each party's statements are kept visibly separate.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { CATEGORIES, EVIDENCE_LABELS } from "./complaintConfig.ts";
import { OFFICIAL } from "./escalation.ts";
import { openAddress } from "./address.ts";
import { formatInr } from "./money.ts";
import { complaintView } from "./complaints.ts";
import type { Deps } from "./orderCore.ts";
import type { Buyer, Order, OrderHistory, Payment, Refund, Shipment, TrackingEvent } from "./types.ts";
import { fail, nowIso } from "./util.ts";

export const DISCLAIMER = "This report is prepared from the information available in Awaaz Dukaan and statements provided by the complainant. It is not an official police complaint, legal opinion or finding of fraud.";

export type ReportItem = { label: string; value: string };
export type ReportSection = { title: string; source: "platform" | "buyer" | "seller" | "review" | "info"; note?: string; items: ReportItem[] };

const inr = (p: number) => formatInr(p).replace("₹", "Rs. ");
const day = (s?: string) => (s ? s.slice(0, 16).replace("T", " ") + " UTC" : "n/a");

/** The sections the buyer reviews before approving. The PDF is rendered from exactly this. */
export async function reportSections(d: Deps, buyerId: string, complaintId: string, includeContact: boolean): Promise<{ sections: ReportSection[]; complaintId: string }> {
  const view = await complaintView(d, { role: "buyer", id: buyerId }, complaintId);
  const c = view.complaint;
  const buyer = await d.db.get<Buyer>("buyers", buyerId);
  const order = c.orderId ? await d.db.get<Order>("orders", c.orderId) : null;
  const sections: ReportSection[] = [];

  if (includeContact && buyer) {
    const a = order ? openAddress(order) : null;
    sections.push({ title: "Complainant (shared with your consent)", source: "buyer", items: [{ label: "Name", value: buyer.name }, { label: "Mobile", value: "+" + buyer.phone }, ...(a ? [{ label: "Delivery address", value: `${a.house}, ${a.street}, ${a.city}, ${a.district}, ${a.state} ${a.pin}` }] : [])] });
  }

  if (order) {
    const [payments, refunds, shipments, history, events] = await Promise.all([
      d.db.list<Payment>("payments", { orderId: order.id }, { oldestFirst: true }),
      d.db.list<Refund>("refunds", { orderId: order.id }, { oldestFirst: true }),
      d.db.list<Shipment>("shipments", { orderId: order.id }, { limit: 1 }),
      d.db.list<OrderHistory>("order_history", { orderId: order.id }, { oldestFirst: true }),
      d.db.list<TrackingEvent>("tracking_events", { orderId: order.id }, { oldestFirst: true, limit: 200 }),
    ]);
    const artisan = await d.dir.getArtisan(order.artisanId);
    const ok = payments.find((p) => p.status === "successful");
    const items: ReportItem[] = [
      { label: "Order ID", value: order.id },
      { label: "Order created", value: day(order.createdAt) },
      { label: "Product (price fixed at order time)", value: `${order.items[0].title_en} x ${order.items[0].quantity} @ ${inr(order.items[0].unitPricePaise)}` },
      { label: "Seller", value: artisan ? `${artisan.name}, ${artisan.district} (${artisan.id})${artisan.verified ? ", identity confirmed by a cooperative" : ""}` : order.artisanId },
      { label: "Order total", value: `${inr(order.amounts.total)} (items ${inr(order.amounts.subtotal)}, shipping ${inr(order.amounts.shipping)}, tax ${inr(order.amounts.tax)})` },
      { label: "Payment method", value: order.paymentMethod === "upi_direct" ? "Direct UPI to the seller (not processed by Awaaz Dukaan)" : order.paymentMethod === "cod" ? "Cash on delivery" : "Online payment gateway" },
      { label: "Payment status", value: order.paymentStatus.replace(/_/g, " ") },
      { label: "Amount paid", value: ok ? inr(ok.amountPaise) : "No successful payment recorded" },
      { label: "Payment date", value: day(ok?.paidAt) },
      { label: "Payment transaction reference", value: ok ? (ok.gatewayPaymentId ?? "n/a") + (ok.utr ? ` (UPI ref reported by buyer: ${ok.utr})` : "") : "n/a" },
      { label: "How payment was verified", value: ok ? ok.verification.replace(/_/g, " ") : "n/a" },
      { label: "Promised dispatch date", value: order.dispatchBy ? order.dispatchBy.slice(0, 10) : "Not set (order not accepted)" },
      { label: "Current order status", value: order.status.replace(/_/g, " ") + (order.delayed ? " (marked delayed)" : "") },
    ];
    const sh = shipments[0];
    if (sh) items.push({ label: "Shipment", value: `${sh.courierName}, tracking ${sh.awb}. ${sh.mode === "api" ? "Tracking comes from the courier." : "Tracking was entered by the seller and is NOT courier-verified."} Status: ${sh.status.replace(/_/g, " ")}.` });
    else items.push({ label: "Shipment", value: "No shipment recorded" });
    if (order.deliveryEvidence) items.push({ label: "Delivery record", value: `${order.deliveryEvidence.source.replace("_", " ")} on ${day(order.deliveryEvidence.at)}${order.deliveryEvidence.ref ? ": " + order.deliveryEvidence.ref : ""}` });
    for (const r of refunds) items.push({ label: "Refund " + r.id, value: `${inr(r.amountPaise)}, ${r.status}${r.reference ? ", ref " + r.reference : ""} (${r.mode === "gateway" ? "via gateway" : "seller to send by UPI"})` });
    sections.push({ title: "Verified platform records", source: "platform", note: "Recorded automatically by Awaaz Dukaan systems.", items });
    sections.push({ title: "Order timeline (platform)", source: "platform", items: history.map((h) => ({ label: day(h.createdAt), value: `${h.from ? h.from.replace(/_/g, " ") + " → " : ""}${h.to.replace(/_/g, " ")} (${h.actorRole}${h.note ? ": " + h.note : ""})` })) });
    if (events.length) sections.push({ title: "Courier / tracking events", source: "platform", note: shipments[0]?.mode === "api" ? "Reported by the courier." : "Reported by the seller.", items: events.map((e) => ({ label: day(e.occurredAt), value: `${e.rawStatus}${e.location ? " (" + e.location + ")" : ""}` })) });
  }

  sections.push({
    title: "Complaint (statements by the buyer)", source: "buyer", note: "These are the buyer's own statements and have not been independently verified.",
    items: [
      { label: "Complaint ID", value: c.id }, { label: "Submitted", value: day(c.createdAt) }, { label: "Category", value: CATEGORIES[c.category].en },
      { label: "Summary", value: c.summary }, { label: "Details", value: c.details }, { label: "Date of incident", value: c.incidentDate },
      { label: "Amount involved", value: inr(c.amountPaise) }, { label: "Resolution sought", value: c.desiredResolution },
      ...Object.entries(c.answers).map(([k, v]) => ({ label: CATEGORIES[c.category].questions.find((q) => q.id === k)?.en ?? k, value: v })),
      ...(c.transactionRef ? [{ label: "Transaction reference given by buyer", value: c.transactionRef }] : []),
    ],
  });
  const sellerMsgs = view.messages.filter((m) => m.authorRole === "artisan" && m.kind === "message");
  if (sellerMsgs.length) sections.push({ title: "Seller's response (statements by the seller)", source: "seller", note: "The seller's own statements, not verified.", items: sellerMsgs.map((m) => ({ label: day(m.createdAt), value: m.body })) });
  sections.push({ title: "Awaaz Dukaan review", source: "review", items: [
    ...c.autoReview.findings.map((f) => ({ label: "Automatic check", value: f.en })),
    { label: "Complaint status", value: view.statusLabel.en },
    ...view.resolutions.filter((r) => r.status === "final" || r.status === "accepted").map((r) => ({ label: "Decision", value: `${r.type.replace(/_/g, " ")}: ${r.explanation}` })),
  ] });
  if (view.evidence.length) sections.push({ title: "Evidence on file", source: "buyer", note: "Files are held securely in Awaaz Dukaan. The SHA-256 lets anyone confirm a file later supplied is unchanged.", items: view.evidence.map((e) => ({ label: `${EVIDENCE_LABELS[e.kind].en} (${e.uploadedByRole}, ${day(e.createdAt)})`, value: `${e.fileName}, ${Math.round(e.size / 1024)} KB, SHA-256 ${e.sha256}` })) });
  sections.push({ title: "Where to take this next (official channels)", source: "info", items: [
    { label: OFFICIAL.consumerHelpline.name, value: `${OFFICIAL.consumerHelpline.phone} (${OFFICIAL.consumerHelpline.hours}); WhatsApp ${OFFICIAL.consumerHelpline.whatsapp}; ${OFFICIAL.consumerHelpline.url}` },
    { label: OFFICIAL.cybercrime.helplineName, value: `${OFFICIAL.cybercrime.helpline}, and report at ${OFFICIAL.cybercrime.url}` },
    { label: OFFICIAL.police.name, value: `${OFFICIAL.police.phone} (immediate danger or emergencies)` },
    { label: "Note", value: "This report is not sent to any authority by Awaaz Dukaan. You decide whether to use it." },
  ] });
  return { sections, complaintId };
}

const WIN = /[^\x20-\x7E\u00A0-\u00FF\u2018\u2019\u201C\u201D\u2013\u2014\u2022\u2026]/g;
const SUBS: Record<string, string> = { "\u2018": "'", "\u2019": "'", "\u201C": '"', "\u201D": '"', "\u2013": "-", "\u2014": "-", "\u2022": "*", "\u2026": "...", "→": "->", "\u00A0": " " };

export function pdfSafe(s: string): { text: string; lossy: boolean } {
  let lossy = false;
  const t = s.replace(/[\u2018\u2019\u201C\u201D\u2013\u2014\u2022\u2026→\u00A0]/g, (m) => SUBS[m]).replace(/\n/g, " ").replace(WIN, () => ((lossy = true), "?"));
  return { text: t, lossy };
}

export async function buildReportPdf(d: Deps, buyerId: string, complaintId: string, opts: { approved: boolean; includeContact: boolean }): Promise<Uint8Array> {
  if (!opts.approved) fail("approval_required", 400, "Review the report and confirm before downloading it.");
  const { sections } = await reportSections(d, buyerId, complaintId, opts.includeContact);
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Complaint report ${complaintId}`);
  pdf.setProducer("Awaaz Dukaan");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 595, H = 842, M = 48, LH = 13;
  let page: PDFPage = pdf.addPage([W, H]);
  let y = H - M;
  let lossy = false;
  const ink = rgb(0.17, 0.13, 0.09), clay = rgb(0.7, 0.28, 0.17), muted = rgb(0.35, 0.3, 0.25);
  const ensure = (h: number) => {
    if (y - h < M + 20) { page = pdf.addPage([W, H]); y = H - M; }
  };
  const wrap = (txt: string, f: PDFFont, size: number, width: number): string[] => {
    const { text, lossy: l } = pdfSafe(txt);
    if (l) lossy = true;
    const out: string[] = [];
    let line = "";
    for (const word of text.split(/\s+/)) {
      let w = word;
      while (f.widthOfTextAtSize(w, size) > width) { // very long tokens (hashes, urls)
        let cut = w.length - 1;
        while (cut > 1 && f.widthOfTextAtSize(w.slice(0, cut), size) > width) cut--;
        if (line) { out.push(line); line = ""; }
        out.push(w.slice(0, cut));
        w = w.slice(cut);
      }
      const next = line ? line + " " + w : w;
      if (f.widthOfTextAtSize(next, size) > width && line) { out.push(line); line = w; } else line = next;
    }
    if (line) out.push(line);
    return out;
  };
  const text = (t: string, o: { f?: PDFFont; size?: number; color?: ReturnType<typeof rgb>; x?: number; width?: number } = {}) => {
    const f = o.f ?? font, size = o.size ?? 9.5, x = o.x ?? M, width = o.width ?? W - M - x;
    for (const l of wrap(t, f, size, width)) { ensure(LH); page.drawText(l, { x, y: y - size, size, font: f, color: o.color ?? ink }); y -= LH; }
  };

  page.drawRectangle({ x: 0, y: H - 70, width: W, height: 70, color: rgb(0.98, 0.96, 0.93) });
  page.drawText("Complaint report", { x: M, y: H - 38, size: 20, font: bold, color: clay });
  page.drawText(`Awaaz Dukaan  |  Complaint ${complaintId}  |  Prepared ${day(nowIso())}`, { x: M, y: H - 56, size: 9, font, color: muted });
  y = H - 90;
  text(DISCLAIMER, { f: bold, size: 9, color: clay });
  y -= 6;
  const tag: Record<ReportSection["source"], string> = { platform: "VERIFIED PLATFORM RECORD", buyer: "BUYER STATEMENT", seller: "SELLER STATEMENT", review: "AWAAZ DUKAAN REVIEW", info: "INFORMATION" };
  for (const s of sections) {
    ensure(50);
    y -= 6;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: rgb(0.89, 0.84, 0.74) });
    y -= 6;
    text(s.title, { f: bold, size: 12 });
    text(tag[s.source] + (s.note ? ". " + s.note : ""), { size: 8, color: muted });
    y -= 3;
    for (const it of s.items) {
      ensure(LH * 2);
      const lw = 150;
      const before = y;
      const lines = wrap(it.label, bold, 8.5, lw - 6);
      lines.forEach((l, i) => page.drawText(l, { x: M, y: before - 8.5 - i * LH, size: 8.5, font: bold, color: muted }));
      const labelH = lines.length * LH;
      const start = y;
      text(it.value, { x: M + lw, size: 9 });
      y = Math.min(y, start - 0) ; // value block already advanced y
      if (start - y < labelH) y = start - labelH;
      y -= 2;
    }
  }
  y -= 10;
  if (lossy) text("Note: some text was written in a script this PDF cannot display (for example Hindi) and shows as '?'. The original text is kept in the Awaaz Dukaan record.", { size: 8, color: muted });
  const pages = pdf.getPages();
  pages.forEach((p, i) => p.drawText(`Page ${i + 1} of ${pages.length}  |  Complaint ${complaintId}  |  Not an official police complaint, legal opinion or finding of fraud`, { x: M, y: 24, size: 7.5, font, color: muted }));
  return pdf.save();
}

