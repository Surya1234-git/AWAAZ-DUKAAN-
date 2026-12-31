import { deps } from "@/lib/commerce/wiring";
import { addPackagePhoto } from "@/lib/commerce/shipping";
import { artisanAuth, handle, json, limit } from "@/lib/commerce/http";
import { MAX_UPLOAD_BYTES } from "@/lib/commerce/files";
import { CommerceError } from "@/lib/commerce/util";
import { isDbId } from "@/lib/commerce/db";

export const POST = (req: Request, ctx: { params: Promise<{ id: string }> }) =>
  handle(async () => {
    const a = await artisanAuth(req);
    await limit(req, "pkg-photo", 20, 3600_000);
    const { id } = await ctx.params;
    if (!isDbId(id)) throw new CommerceError("not_found", 404);
    if (Number(req.headers.get("content-length") ?? 0) > MAX_UPLOAD_BYTES + 100_000) throw new CommerceError("file_too_large", 413);
    const f = (await req.formData()).get("file");
    if (!(f instanceof File)) throw new CommerceError("file_required", 400);
    return json({ photoId: await addPackagePhoto(deps(), a.id, id, new Uint8Array(await f.arrayBuffer())) }, 201);
  });
