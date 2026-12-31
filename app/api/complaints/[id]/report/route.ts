import { deps } from "@/lib/commerce/wiring";
import { buildReportPdf, reportSections, DISCLAIMER } from "@/lib/commerce/report";
import { buyerAuth, file, handle, json, limit, readJson } from "@/lib/commerce/http";
import { isDbId } from "@/lib/commerce/db";
import { CommerceError } from "@/lib/commerce/util";
import { appendAudit } from "@/lib/commerce/audit";

// GET  = preview exactly what the report will contain (so the buyer can review it).
// POST = {approved:true} generates and downloads the PDF. Nothing is ever sent to the police or any authority.
export const GET = (req: Request, ctx: { params: Promise<{ id: string }> }) =>
  handle(async () => {
    const buyer = await buyerAuth(req);
    const { id } = await ctx.params;
    if (!isDbId(id)) throw new CommerceError("not_found", 404);
    const includeContact = new URL(req.url).searchParams.get("includeContact") === "1";
    const r = await reportSections(deps(), buyer.id, id, includeContact);
    return json({ ...r, disclaimer: DISCLAIMER });
  });

export const POST = (req: Request, ctx: { params: Promise<{ id: string }> }) =>
  handle(async () => {
    const buyer = await buyerAuth(req);
    await limit(req, "report-pdf", 10, 3600_000);
    const { id } = await ctx.params;
    if (!isDbId(id)) throw new CommerceError("not_found", 404);
    const b = await readJson(req);
    const d = deps();
    const pdf = await buildReportPdf(d, buyer.id, id, { approved: b.approved === true, includeContact: b.includeContact === true });
    await appendAudit(d.db, id, { role: "buyer", id: buyer.id }, "report.generated", { includeContact: b.includeContact === true }).catch(() => {});
    return file(pdf, "application/pdf", `complaint-report-${id}.pdf`);
  });
