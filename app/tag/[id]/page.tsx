import Link from "next/link";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { getStore, isSafeId } from "@/lib/store";
import { baseUrl } from "@/lib/server";
import PrintButton from "@/components/PrintButton";

export const dynamic = "force-dynamic";
export const metadata = { title: "हैंगटैग · Hangtag", robots: { index: false } };

// Printable hangtag: attach it to the physical product. Scanning the QR opens the signed proof for exactly this item.
// Use Print -> "Save as PDF" or print on sticker paper. ?n=6 prints six tags on one sheet.
export default async function Tag({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ n?: string }> }) {
  const { id } = await params;
  const n = Math.min(12, Math.max(1, Number((await searchParams).n) || 1));
  if (!isSafeId(id)) notFound();
  const store = getStore();
  const p = await store.getProduct(id);
  if (!p || p.status !== "published" || !p.record) notFound();
  const artisan = await store.getArtisan(p.artisanId);
  if (!artisan) notFound();

  const base = await baseUrl();
  const verifyUrl = `${base}/verify/${p.id}`;
  const qr = await QRCode.toString(verifyUrl, { type: "svg", margin: 0, width: 220, errorCorrectionLevel: "M" });

  const tag = (i: number) => (
    <div key={i} className="tag break-inside-avoid rounded-xl border-2 border-ink p-3" style={{ width: "9.5cm" }}>
      <div className="flex items-start gap-3">
        <div className="h-[3.2cm] w-[3.2cm] shrink-0 [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: qr }} />
        <div className="min-w-0 text-[11px] leading-snug">
          <div className="text-[9px] font-bold uppercase tracking-wide text-muted">आवाज़ दुकान · Awaaz Dukaan</div>
          <div className="mt-0.5 text-[15px] font-bold leading-tight">{p.listing.title_hi}</div>
          <div className="text-[11px]">{p.listing.title_en}</div>
          <div className="mt-1 font-semibold">{artisan.name} · {artisan.district}</div>
          <div>{artisan.craft}</div>
          <div className="mt-1 text-[13px] font-bold">₹{p.listing.priceInr.toLocaleString("en-IN")}</div>
        </div>
      </div>
      <div className="mt-2 border-t border-ink pt-1 text-[10px] leading-snug">
        <strong>स्कैन करके असलियत जाँचिए · Scan to verify</strong>
        {artisan.verified ? " · ✓ पहचान सत्यापित" : ""}
        <div className="break-all text-[8px] text-muted">{verifyUrl} · key {p.keyId ?? ""}</div>
      </div>
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="no-print space-y-3">
        <h1 className="text-2xl font-bold">हैंगटैग छापिए · Print hangtag</h1>
        <p className="text-sm text-muted">Print this and tie or stick it on the product. Anyone who scans it sees the signed proof for this exact item. It proves the record is unchanged since publishing; it does not prove the item is handmade.</p>
        <div className="flex flex-wrap items-center gap-2">
          <PrintButton label="Print / Save as PDF" />
          {[1, 6, 12].map((c) => (
            <Link key={c} href={`/tag/${p.id}?n=${c}`} className={`inline-flex min-h-12 items-center rounded-full border px-4 font-semibold ${c === n ? "border-clay bg-sand" : "border-line bg-white"}`}>
              {c} {c === 1 ? "tag" : "tags"}
            </Link>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-3">{Array.from({ length: n }, (_, i) => tag(i))}</div>
      <Link href={`/shop/${p.id}`} className="no-print block text-center font-semibold text-indigo-deep underline">← Back to product</Link>
    </div>
  );
}
