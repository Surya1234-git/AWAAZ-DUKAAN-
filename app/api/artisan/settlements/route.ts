import { deps } from "@/lib/commerce/wiring";
import { artisanAuth, handle, json } from "@/lib/commerce/http";
import { gatewayConfigured } from "@/lib/commerce/providers";
import type { Order, Settlement } from "@/lib/commerce/types";

// What the artisan is owed for each order. It is a ledger: Awaaz Dukaan does not hold customer funds unless a settlement provider is wired in.
export const GET = (req: Request) =>
  handle(async () => {
    const a = await artisanAuth(req);
    const d = deps();
    const list = await d.db.list<Settlement>("settlements", { artisanId: a.id }, { limit: 500 });
    const orders = await Promise.all(list.map((s) => d.db.get<Order>("orders", s.orderId)));
    return json({
      holdsFunds: false,
      gateway: gatewayConfigured(),
      settlements: list.map((s, i) => ({ orderId: s.orderId, title: orders[i]?.items[0]?.title_en ?? "", mode: s.mode, status: s.status, grossPaise: s.grossPaise, platformFeePaise: s.platformFeePaise, refundedPaise: s.refundedPaise, payablePaise: s.payablePaise, reference: s.reference, createdAt: s.createdAt })),
    });
  });
