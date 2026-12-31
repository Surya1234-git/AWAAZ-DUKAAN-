import { deps } from "@/lib/commerce/wiring";
import { handleCourierWebhook } from "@/lib/commerce/shipping";
import { handle, json } from "@/lib/commerce/http";

export const POST = (req: Request, ctx: { params: Promise<{ provider: string }> }) =>
  handle(async () => {
    const { provider } = await ctx.params;
    const raw = await req.text();
    if (raw.length > 256 * 1024) return json({ error: "too_large" }, 413);
    const r = await handleCourierWebhook(deps(), provider.slice(0, 20), raw, req.headers);
    return json({ ok: r.status === 200, outcome: r.outcome }, r.status);
  });
