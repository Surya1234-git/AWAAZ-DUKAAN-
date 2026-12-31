import { deps } from "@/lib/commerce/wiring";
import { handleRazorpayWebhook } from "@/lib/commerce/gatewayHandlers";
import { handle, json } from "@/lib/commerce/http";

// Razorpay calls this server-to-server. The body is verified against the RAW text, so we must read it as text.
export const POST = (req: Request) =>
  handle(async () => {
    const raw = await req.text();
    if (raw.length > 256 * 1024) return json({ error: "too_large" }, 413);
    const r = await handleRazorpayWebhook(deps(), raw, { signature: req.headers.get("x-razorpay-signature"), eventId: req.headers.get("x-razorpay-event-id") });
    return json({ ok: r.status === 200, outcome: r.outcome }, r.status);
  });
