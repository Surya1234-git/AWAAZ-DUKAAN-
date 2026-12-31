import { deps } from "@/lib/commerce/wiring";
import { addEvidence } from "@/lib/commerce/complaints";
import { anyViewer, handle, json, limit } from "@/lib/commerce/http";
import { MAX_UPLOAD_BYTES } from "@/lib/commerce/files";
import { isDbId } from "@/lib/commerce/db";
import { CommerceError } from "@/lib/commerce/util";

export const POST = (req: Request, ctx: { params: Promise<{ id: string }> }) =>
  handle(async () => {
    const v = await anyViewer(req);
    await limit(req, "evidence-upload", 30, 3600_000);
    const { id } = await ctx.params;
    if (!isDbId(id)) throw new CommerceError("not_found", 404);
    if (Number(req.headers.get("content-length") ?? 0) > MAX_UPLOAD_BYTES + 100_000) throw new CommerceError("file_too_large", 413, "Files can be at most 5 MB.");
    const form = await req.formData();
    const f = form.get("file");
    if (!(f instanceof File)) throw new CommerceError("file_required", 400);
    const ev = await addEvidence(deps(), v, id, String(form.get("kind") ?? "other"), f.name, new Uint8Array(await f.arrayBuffer()));
    return json({ id: ev.id, kind: ev.kind, fileName: ev.fileName, size: ev.size, sha256: ev.sha256 }, 201);
  });
