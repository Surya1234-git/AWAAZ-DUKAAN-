import { getStore } from "@/lib/store";
import { json, requireArtisan } from "@/lib/server";
import { telegramEnabled } from "@/lib/telegram";

// The artisan's own dashboard data (needs their id + token).
export async function GET(req: Request) {
  const artisan = await requireArtisan(req);
  if (artisan instanceof Response) return artisan;
  const store = getStore();
  const products = await store.listPublished({ artisanId: artisan.id, limit: 200 });
  const stats = await store.getStats(products.map((p) => p.id));
  return json({
    artisan: { id: artisan.id, name: artisan.name, district: artisan.district, craft: artisan.craft, phone: artisan.phone, verified: artisan.verified, upiId: artisan.upiId ?? "" },
    telegram: { enabled: telegramEnabled(), linked: Boolean(artisan.tg?.chatId), bot: process.env.TELEGRAM_BOT_USERNAME ?? "" },
    products: products.map((p) => ({
      id: p.id,
      title_hi: p.listing.title_hi,
      title_en: p.listing.title_en,
      priceInr: p.listing.priceInr,
      publishedAt: p.publishedAt,
      reviewStatus: p.reviewStatus,
      edits: p.history?.length ?? 0,
      views: stats[p.id]?.views ?? 0,
      taps: stats[p.id]?.taps ?? 0,
    })),
  });
}
