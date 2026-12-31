import { PipelineError, createDraft } from "@/lib/pipeline";
import { json, rateLimited, requireArtisan } from "@/lib/server";

export const maxDuration = 60;

const MAX_IMAGE = 8 * 1024 * 1024;
const MAX_AUDIO = 10 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export async function POST(req: Request) {
  const artisan = await requireArtisan(req);
  if (artisan instanceof Response) return artisan;
  if (await rateLimited("draft:" + artisan.id, 30, 60 * 60_000)) return json({ error: "rate_limited" }, 429);

  let fd: FormData;
  try {
    fd = await req.formData();
  } catch {
    return json({ error: "bad_form" }, 400);
  }
  const image = fd.get("image");
  const audio = fd.get("audio");
  const typed = String(fd.get("text") ?? "").trim().slice(0, 2000);

  if (!(image instanceof File) || image.size === 0) return json({ error: "image_required" }, 400);
  if (!IMAGE_TYPES.has(image.type)) return json({ error: "image_type" }, 415);
  if (image.size > MAX_IMAGE) return json({ error: "image_too_large" }, 413);
  if (audio instanceof File && audio.size > MAX_AUDIO) return json({ error: "audio_too_large" }, 413);

  try {
    const result = await createDraft(artisan, {
      image: { bytes: Buffer.from(await image.arrayBuffer()), mime: image.type },
      audio: audio instanceof File && audio.size > 0 ? { blob: audio, name: audio.name || "voice.webm" } : undefined,
      typed,
    });
    return json(result);
  } catch (e) {
    if (e instanceof PipelineError) return json({ error: e.code, hint: e.hint }, e.status);
    throw e;
  }
}
