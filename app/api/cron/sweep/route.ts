import { deps } from "@/lib/commerce/wiring";
import { runSweeps } from "@/lib/commerce/sweeps";
import { handle, json } from "@/lib/commerce/http";
import { safeEqual } from "@/lib/server";

// For a scheduler (Vercel Cron, GitHub Actions, cron-job.org): GET with  Authorization: Bearer <CRON_SECRET>.
export const GET = (req: Request) =>
  handle(async () => {
    const secret = process.env.CRON_SECRET?.trim() ?? "";
    if (secret.length < 16) return json({ error: "cron_disabled", message: "Set CRON_SECRET (16+ characters) to enable this endpoint." }, 503);
    const got = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!safeEqual(got, secret)) return json({ error: "auth_required" }, 401);
    return json({ report: await runSweeps(deps()) });
  });
