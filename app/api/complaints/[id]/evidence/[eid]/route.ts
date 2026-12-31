import { deps } from "@/lib/commerce/wiring";
import { getEvidenceFile } from "@/lib/commerce/complaints";
import { anyViewer, file, handle } from "@/lib/commerce/http";
import { isDbId } from "@/lib/commerce/db";
import { CommerceError } from "@/lib/commerce/util";

// Evidence is never public. Every fetch needs the owner's, the artisan's (limited kinds) or an admin's credentials, and is audit-logged.
export const GET = (req: Request, ctx: { params: Promise<{ id: string; eid: string }> }) =>
  handle(async () => {
    const v = await anyViewer(req);
    const { id, eid } = await ctx.params;
    if (!isDbId(id) || !isDbId(eid)) throw new CommerceError("not_found", 404);
    const r = await getEvidenceFile(deps(), v, id, eid);
    const ext = r.evidence.mime === "application/pdf" ? "pdf" : "jpg";
    return file(r.bytes, r.mime, `${r.evidence.id}.${ext}`, r.mime !== "application/pdf");
  });
