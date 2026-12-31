import Link from "next/link";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";
export const metadata = { title: "Impact · Awaaz Dukaan" };

const median = (xs: number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// Aggregate numbers only: no names, phone numbers or individual products. Live counts from this deployment's data.
// Seeded "(demo)" shops are excluded. Test accounts you create by hand are NOT, so clear them before quoting figures.
export default async function Impact() {
  const store = getStore();
  const [allArtisans, allProducts] = await Promise.all([store.listArtisans().catch(() => []), store.listPublished({ limit: 1000 }).catch(() => [])]);
  // Seeded demo shops (names ending "(demo)") are left out so the numbers reflect real use only.
  const isDemo = (name: string) => /\(demo\)/i.test(name);
  const demoIds = new Set(allArtisans.filter((a) => isDemo(a.name)).map((a) => a.id));
  const artisans = allArtisans.filter((a) => !demoIds.has(a.id));
  const products = allProducts.filter((p) => !demoIds.has(p.artisanId));
  const stats = await store.getStats(products.map((p) => p.id)).catch(() => ({}) as Record<string, { views: number; taps: number }>);

  const verified = artisans.filter((a) => a.verified).length;
  const byDistrict = new Map<string, { artisans: number; products: number }>();
  for (const a of artisans) byDistrict.set(a.district, { artisans: (byDistrict.get(a.district)?.artisans ?? 0) + 1, products: byDistrict.get(a.district)?.products ?? 0 });
  const owner = new Map(artisans.map((a) => [a.id, a.district]));
  for (const p of products) {
    const d = owner.get(p.artisanId);
    if (d && byDistrict.has(d)) byDistrict.get(d)!.products++;
  }
  const rows = [...byDistrict.entries()].sort((a, b) => b[1].products - a[1].products || b[1].artisans - a[1].artisans);
  const max = Math.max(1, ...rows.map(([, v]) => v.products));
  const medMs = median(products.map((p) => p.metrics?.totalMs).filter((n): n is number => typeof n === "number" && n > 0));
  const withVoice = products.filter((p) => p.metrics?.sttEngine && p.metrics.sttEngine !== "typed").length;
  const reviewed = products.filter((p) => p.reviewStatus === "needs_review").length;
  const edited = products.filter((p) => (p.history?.length ?? 0) > 0).length;
  const views = Object.values(stats).reduce((n, s) => n + s.views, 0);
  const taps = Object.values(stats).reduce((n, s) => n + s.taps, 0);

  const tiles: [string, string, string][] = [
    [String(artisans.length), "कारीगर जुड़े", "Artisans onboarded"],
    [String(verified), "सत्यापित", "Identity-verified by a cooperative"],
    [String(products.length), "उत्पाद प्रकाशित", "Products published"],
    [String(withVoice), "आवाज़ से बने", "Listings made by voice"],
    [medMs === null ? "—" : `${(medMs / 1000).toFixed(1)}s`, "औसत प्रोसेसिंग समय", "Median server time to build a listing"],
    [String(taps), "WhatsApp पूछताछ", `Inquiries (from ${views} shop views)`],
  ];

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Impact · असर</h1>
      <p className="text-sm text-muted">Live counts from this deployment{demoIds.size > 0 ? ` (${demoIds.size} demo ${demoIds.size === 1 ? "shop" : "shops"} excluded)` : ""}. The processing time is the server&apos;s time to turn a voice note and photo into a listing (it excludes recording and review time).</p>
      {artisans.length === 0 && (
        <p className="rounded-2xl border border-dashed border-line bg-white p-5 text-muted">
          अभी कोई असली दुकान नहीं है। No real shops yet{demoIds.size > 0 ? " (the seeded demo shops are not counted)" : ""}. These numbers fill in as artisans publish.
        </p>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {tiles.map(([n, hi, en]) => (
          <div key={en} className="rounded-2xl border border-line bg-white p-4 text-center">
            <div className="text-3xl font-bold text-clay">{n}</div>
            <div className="mt-1 text-sm font-semibold">{hi}</div>
            <div className="text-xs text-muted">{en}</div>
          </div>
        ))}
      </div>

      <section className="rounded-2xl border border-line bg-white p-4">
        <h2 className="mb-3 font-bold">ज़िले के हिसाब से · By district</h2>
        {rows.length === 0 ? (
          <p className="text-muted">No data yet.</p>
        ) : (
          <ul className="space-y-2">
            {rows.map(([d, v]) => (
              <li key={d} className="text-sm">
                <div className="flex justify-between"><span className="font-semibold">{d}</span><span className="text-muted">{v.products} products · {v.artisans} artisans</span></div>
                <div className="mt-1 h-3 overflow-hidden rounded-full bg-sand"><div className="h-full rounded-full bg-clay" style={{ width: `${(v.products / max) * 100}%` }} /></div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-2xl border border-line bg-white p-4 text-sm">
        <h2 className="mb-1 font-bold">Trust signals</h2>
        <p>{edited} listings were edited and re-signed (history kept and chained). {reviewed} are waiting for a cooperative craft review.</p>
      </section>
      <p className="text-center text-sm"><Link href="/browse" className="font-semibold text-indigo-deep underline">Browse all products →</Link></p>
    </div>
  );
}
