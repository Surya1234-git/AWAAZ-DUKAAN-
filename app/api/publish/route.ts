import { PipelineError, publishDraft } from "@/lib/pipeline";
import { isSafeId } from "@/lib/store";
import { json, requireArtisan } from "@/lib/server";

export async function POST(req: Request) {
  const artisan = await requireArtisan(req);
  if (artisan instanceof Response) return artisan;

  let body: { draftId?: unknown; listing?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_json" }, 400);
  }
  const draftId = typeof body.draftId === "string" ? body.draftId : "";
  if (!isSafeId(draftId)) return json({ error: "bad_draft" }, 400);

  try {
    return json(await publishDraft(artisan, draftId, body.listing));
  } catch (e) {
    if (e instanceof PipelineError) return json({ error: e.code, hint: e.hint }, e.status);
    throw e;
  }
}
