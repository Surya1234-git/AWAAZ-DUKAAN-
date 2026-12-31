import { notFound } from "next/navigation";
import { getStore, isSafeId } from "@/lib/store";
import { ProductCard } from "@/components/ProductCard";

export const dynamic = "force-dynamic";

export default async function Storefront({ params }: { params: Promise<{ artisanId: string }> }) {
  const { artisanId } = await params;
  if (!isSafeId(artisanId)) notFound();
  const store = getStore();
  const artisan = await store.getArtisan(artisanId);
  if (!artisan) notFound();
  const products = await store.listPublished({ artisanId, limit: 60 });

  return (
    <div className="space-y-6">
      <header className="rounded-3xl bg-sand p-6">
        <h1 className="text-3xl font-bold">{artisan.name} की दुकान</h1>
        <p className="mt-1 text-muted">{artisan.craft} · {artisan.district}</p>
        <p className="mt-2 inline-block rounded-full bg-white px-3 py-1 text-sm font-semibold">
          {artisan.verified ? "✓ Verified artisan" : "Identity not yet confirmed"} · {artisan.id}
        </p>
      </header>
      {products.length === 0 ? (
        <p className="text-muted">No products yet.</p>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {products.map((p) => <ProductCard key={p.id} p={p} />)}
        </div>
      )}
    </div>
  );
}
