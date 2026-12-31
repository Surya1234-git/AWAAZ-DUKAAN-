import Link from "next/link";
import type { Product } from "@/lib/types";

export type CardArtisan = { name: string; district: string; verified: boolean };

export function ProductCard({ p, artisan }: { p: Product; artisan?: CardArtisan }) {
  return (
    <Link
      href={`/shop/${p.id}`}
      className="group block overflow-hidden rounded-2xl border border-line bg-white shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md motion-reduce:transition-none motion-reduce:hover:translate-y-0"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/api/image/${p.id}?w=480`} srcSet={`/api/image/${p.id}?w=240 240w, /api/image/${p.id}?w=480 480w`} sizes="(min-width: 640px) 220px, 45vw" alt={p.listing.title_en} className="aspect-square w-full object-cover" loading="lazy" />
      <div className="p-3">
        <div className="font-semibold leading-snug group-hover:text-clay">{p.listing.title_hi}</div>
        {p.listing.title_en !== p.listing.title_hi && <div className="truncate text-sm text-muted">{p.listing.title_en}</div>}
        <div className="mt-1 text-base font-bold text-clay">₹{p.listing.priceInr.toLocaleString("en-IN")}</div>
        {artisan && (
          <div className="mt-1 space-y-1 text-sm text-muted">
            <div className="truncate">{artisan.name}</div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>{artisan.district}</span>
              {artisan.verified && <span className="rounded-full bg-leaf-soft px-2 py-0.5 text-xs font-semibold text-leaf">✓ सत्यापित</span>}
            </div>
          </div>
        )}
      </div>
    </Link>
  );
}
