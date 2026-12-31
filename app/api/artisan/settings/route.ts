import { deps } from "@/lib/commerce/wiring";
import { saveSellerSettings, setStock } from "@/lib/commerce/orders";
import { artisanAuth, handle, json, readJson } from "@/lib/commerce/http";
import { getStore } from "@/lib/store";
import type { ProductSettings, SellerSettings } from "@/lib/commerce/types";

export const GET = (req: Request) =>
  handle(async () => {
    const a = await artisanAuth(req);
    const d = deps();
    const [s, products] = await Promise.all([d.db.get<SellerSettings>("seller_settings", a.id), getStore().listPublished({ artisanId: a.id, limit: 200 })]);
    const stock = await Promise.all(products.map(async (p) => ({ id: p.id, title_hi: p.listing.title_hi, title_en: p.listing.title_en, stock: (await d.db.get<ProductSettings>("product_settings", p.id))?.stock ?? null })));
    return json({ pickup: s?.pickup ?? null, defaultDispatchDays: s?.defaultDispatchDays ?? d.policy.defaultDispatchDays, maxDispatchDays: d.policy.maxDispatchDays, products: stock });
  });

export const PUT = (req: Request) =>
  handle(async () => {
    const a = await artisanAuth(req);
    const b = await readJson(req);
    const d = deps();
    if (b.pickup !== undefined || b.defaultDispatchDays !== undefined) await saveSellerSettings(d, a.id, { pickup: b.pickup, defaultDispatchDays: b.defaultDispatchDays });
    if (typeof b.productId === "string") await setStock(d, a.id, b.productId, b.stock === null || b.stock === "" ? null : Number(b.stock));
    return json({ ok: true });
  });
