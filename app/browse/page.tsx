import Link from "next/link";
import { getStore } from "@/lib/store";
import { ProductCard } from "@/components/ProductCard";
import type { Artisan, Product } from "@/lib/types";

export const dynamic = "force-dynamic";
export const metadata = { title: "खोजिए · Browse ODOP crafts" };

const norm = (s: string) => s.toLowerCase().normalize("NFC");

// Buyer discovery: search by word, filter by district and verified artisans. Filtering is in memory over the latest 300
// published products, which is plenty for a hackathon-sized catalogue; move to SQL full-text search before scaling.
export default async function Browse({ searchParams }: { searchParams: Promise<{ q?: string; district?: string; verified?: string }> }) {
  const sp = await searchParams;
  const q = norm((sp.q ?? "").trim().slice(0, 80));
  const district = (sp.district ?? "").trim().slice(0, 60);
  const verifiedOnly = sp.verified === "1";

  const store = getStore();
  const all = await store.listPublished({ limit: 300 }).catch(() => [] as Product[]);
  const artisanIds = [...new Set(all.map((p) => p.artisanId))];
  const artisans = new Map<string, Artisan>();
  for (const a of await Promise.all(artisanIds.map((id) => store.getArtisan(id).catch(() => null)))) if (a) artisans.set(a.id, a);

  // District chips with counts, from the full catalogue (not the filtered one) so they stay stable.
  const counts = new Map<string, number>();
  for (const p of all) {
    const d = artisans.get(p.artisanId)?.district;
    if (d) counts.set(d, (counts.get(d) ?? 0) + 1);
  }

  const results = all.filter((p) => {
    const a = artisans.get(p.artisanId);
    if (!a) return false;
    if (district && a.district.toLowerCase() !== district.toLowerCase()) return false;
    if (verifiedOnly && !a.verified) return false;
    if (!q) return true;
    const hay = norm([p.listing.title_hi, p.listing.title_en, p.listing.description_hi, p.listing.description_en, a.name, a.craft, a.district].join(" "));
    return q.split(/\s+/).every((w) => hay.includes(w));
  });

  const field = "rounded-xl border border-line bg-white px-4 py-3";
  const href = (d: string) => `/browse?${new URLSearchParams({ ...(q ? { q: sp.q ?? "" } : {}), ...(d ? { district: d } : {}), ...(verifiedOnly ? { verified: "1" } : {}) })}`;

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold">खोजिए · Browse ODOP crafts</h1>
      <form method="get" className="space-y-3 rounded-2xl bg-sand p-4">
        <input name="q" defaultValue={sp.q ?? ""} placeholder="कुर्ती, पीतल, बनारसी… · search" className={`${field} w-full`} aria-label="Search" />
        <div className="flex flex-wrap items-center gap-3">
          <select name="district" defaultValue={district} className={field} aria-label="District">
            <option value="">सभी ज़िले · All districts</option>
            {[...counts.keys()].sort().map((d) => <option key={d} value={d}>{d} ({counts.get(d)})</option>)}
          </select>
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input type="checkbox" name="verified" value="1" defaultChecked={verifiedOnly} /> ✓ सत्यापित कारीगर · Verified artisans only
          </label>
          <button className="min-h-12 rounded-full bg-clay px-6 font-bold text-white">खोजिए · Search</button>
        </div>
      </form>

      {counts.size > 0 && (
        <div className="flex flex-wrap gap-2" aria-label="Districts">
          {[...counts.entries()].sort((a, b) => b[1] - a[1]).map(([d, n]) => (
            <Link key={d} href={href(district === d ? "" : d)} className={`rounded-full border px-3 py-1.5 text-sm font-semibold ${district === d ? "border-clay bg-clay text-white" : "border-line bg-white"}`}>
              {d} · {n}
            </Link>
          ))}
        </div>
      )}

      <p className="text-sm text-muted" role="status">{results.length} उत्पाद · {results.length === 1 ? "product" : "products"}</p>
      {results.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-line p-6 text-muted">कुछ नहीं मिला। Nothing found. <Link href="/browse" className="font-semibold text-clay underline">Clear filters</Link></p>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {results.map((p) => <ProductCard key={p.id} p={p} artisan={artisans.get(p.artisanId)} />)}
        </div>
      )}
    </div>
  );
}
