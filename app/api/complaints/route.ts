import { deps } from "@/lib/commerce/wiring";
import { createComplaint, listComplaintsFor } from "@/lib/commerce/complaints";
import { anyViewer, buyerAuth, handle, json, limit, readJson } from "@/lib/commerce/http";
import { CATEGORIES } from "@/lib/commerce/complaintConfig";
import { STATUS_LABEL } from "@/lib/commerce/complaints";

export const GET = (req: Request) =>
  handle(async () => {
    const v = await anyViewer(req);
    const list = await listComplaintsFor(deps(), v);
    return json({ complaints: list.map((c) => ({ id: c.id, orderId: c.orderId, category: c.category, categoryLabel: CATEGORIES[c.category].en, summary: c.summary, status: c.status, statusLabel: STATUS_LABEL[c.status], createdAt: c.createdAt, updatedAt: c.updatedAt, artisanDueBy: v.role === "artisan" ? c.artisanDueBy : undefined })) });
  });

export const POST = (req: Request) =>
  handle(async () => {
    const buyer = await buyerAuth(req);
    await limit(req, "complaint-create", 10, 3600_000);
    const b = await readJson(req);
    const c = await createComplaint(deps(), buyer.id, {
      orderId: b.orderId ? String(b.orderId) : undefined, category: b.category, summary: b.summary, details: b.details, incidentDate: b.incidentDate,
      amountRupees: b.amountRupees, desiredResolution: b.desiredResolution, answers: b.answers, transactionRef: b.transactionRef,
    });
    return json({ complaintId: c.id, status: c.status, createdAt: c.createdAt }, 201);
  });
