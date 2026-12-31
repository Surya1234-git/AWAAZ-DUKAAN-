import Link from "next/link";
import { getStore } from "@/lib/store";
import { ProductCard } from "@/components/ProductCard";
import { CRAFT_SUGGESTIONS } from "@/lib/crafts";

export const dynamic = "force-dynamic";

export default async function Home() {
  const store = getStore();
  const products = await store.listPublished({ limit: 12 }).catch(() => []);
  const artisans = new Map(
    (await Promise.all([...new Set(products.map((p) => p.artisanId))].map((id) => store.getArtisan(id)))).map((a) => [a?.id, a]),
  );

  return (
    <div className="space-y-10">
      <section className="rounded-3xl bg-sand p-6 sm:p-10">
        <p className="text-sm font-medium text-indigo-deep">Hack Uttar Pradesh 2026 · ODOP × Vernacular AI</p>
        <h1 className="mt-2 text-4xl font-bold leading-tight text-clay sm:text-5xl">बोलिए. फ़ोटो खींचिए. बेचिए.</h1>
        <p className="mt-2 text-xl text-ink">Speak. Snap. Sell.</p>
        <p className="mt-4 max-w-xl text-muted">
          One voice note and one photo become a Hindi and English online shop with a WhatsApp order button and a QR card
          that proves who made it. No forms, no typing.
        </p>
        <Link
          href="/sell"
          className="mt-6 flex min-h-14 w-full flex-col items-center justify-center rounded-full bg-clay px-6 py-2 text-lg font-bold leading-tight text-white shadow hover:bg-clay-dark sm:inline-flex sm:w-auto sm:px-10"
        >
          <span>अपनी दुकान बनाइए</span>
          <span className="text-sm font-medium opacity-90">Create your shop</span>
        </Link>
      </section>

      <section className="grid gap-4 sm:grid-cols-3">
        {[
          ["1", "बोलिए · Speak", "Describe the product in Hindi. We write the listing."],
          ["2", "फ़ोटो · Snap", "One photo. AI checks it matches your craft and flags doubts for a human."],
          ["3", "बेचिए · Sell", "Share your shop link. Orders arrive on WhatsApp. A QR card proves it is yours."],
        ].map(([n, h, d]) => (
          <div key={n} className="rounded-2xl border border-line bg-white p-4">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-clay font-bold text-white">{n}</div>
            <h2 className="mt-3 font-bold">{h}</h2>
            <p className="mt-1 text-sm text-muted">{d}</p>
          </div>
        ))}
      </section>

      <section aria-labelledby="discover" className="space-y-4">
        <h2 id="discover" className="text-xl font-bold">खोजिए · Discover ODOP crafts</h2>
        <form action="/browse" method="get" role="search" className="flex gap-2">
          <input name="q" type="search" aria-label="Search products, crafts or districts" placeholder="कुर्ती, पीतल, बनारसी… · search" className="min-h-12 w-full rounded-full border border-line bg-white px-5" />
          <button className="min-h-12 shrink-0 rounded-full bg-clay px-6 font-bold text-white">खोजिए</button>
        </form>
        <div>
          <h3 className="mb-2 text-sm font-semibold text-muted">शिल्प · Browse by craft</h3>
          <ul className="flex flex-wrap gap-2">
            {CRAFT_SUGGESTIONS.map((c) => (
              <li key={c.craft}>
                <Link href={`/browse?q=${encodeURIComponent(c.craft)}`} className="inline-flex min-h-11 items-center rounded-full border border-line bg-white px-4 text-sm font-semibold hover:border-clay">{c.craft_hi}</Link>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3 className="mb-2 text-sm font-semibold text-muted">ज़िला · Browse by district</h3>
          <ul className="flex flex-wrap gap-2">
            {CRAFT_SUGGESTIONS.map((c) => (
              <li key={c.district}>
                <Link href={`/browse?district=${encodeURIComponent(c.district)}`} className="inline-flex min-h-11 items-center rounded-full border border-line bg-white px-4 text-sm font-semibold hover:border-clay">{c.district_hi}</Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section>
        <div className="mb-4 flex items-baseline justify-between"><h2 className="text-xl font-bold">Recent products</h2><Link href="/browse" className="text-sm font-semibold text-indigo-deep underline">सब देखिए · Browse all →</Link></div>
        {products.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-line p-6 text-muted">
            No products yet. Be the first: <Link href="/sell" className="font-semibold text-clay underline">create a shop</Link>.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            {products.map((p) => (
              <ProductCard key={p.id} p={p} artisan={artisans.get(p.artisanId) ?? undefined} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
