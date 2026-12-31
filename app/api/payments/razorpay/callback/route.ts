import { deps } from "@/lib/commerce/wiring";
import { handleRazorpayCallback } from "@/lib/commerce/gatewayHandlers";
import { baseUrl, handle } from "@/lib/commerce/http";

// The buyer's browser returns here after paying. A redirect proves nothing by itself: we verify the signature AND ask Razorpay's API.
export const GET = (req: Request) =>
  handle(async () => {
    const q = new URL(req.url).searchParams;
    const r = await handleRazorpayCallback(deps(), {
      linkId: q.get("razorpay_payment_link_id") ?? "", referenceId: q.get("razorpay_payment_link_reference_id") ?? "",
      status: q.get("razorpay_payment_link_status") ?? "", paymentId: q.get("razorpay_payment_id") ?? "", signature: q.get("razorpay_signature") ?? "",
    });
    const to = r.state === "invalid" ? "/my-orders?payment=unverified" : `/my-orders/${encodeURIComponent(r.orderId)}?payment=${r.state}`;
    return new Response(null, { status: 303, headers: { location: (await baseUrl()) + to, "cache-control": "no-store" } });
  });
