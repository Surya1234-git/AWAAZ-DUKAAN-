import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { getStore, isSafeId } from "@/lib/store";
import { baseUrl } from "@/lib/server";
import { verifyStored } from "@/lib/verify";
import { upiLink } from "@/lib/upi";
import OwnerControls from "@/components/OwnerControls";
import ReportButton from "@/components/ReportButton";
import ShopTracker, { TapLink } from "@/components/ShopTracker";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const store = getStore();
  const p = isSafeId(id) ? await store.getProduct(id).catch(() => null) : null;
  if (!p || p.status !== "published") return { title: "Awaaz Dukaan" };
  const artisan = await store.getArtisan(p.artisanId).catch(() => null);
  const base = await baseUrl();
  const title = `${p.listing.title_hi} · ${p.listing.title_en}`;
  const description = `₹${p.listing.priceInr.toLocaleString("en-IN")} · ${artisan?.name ?? p.record?.artisanName ?? ""}, ${artisan?.district ?? ""} · ${artisan?.craft ?? ""}. WhatsApp पर ऑर्डर कीजिए. Signed, verifiable record.`;
  // WhatsApp/Facebook need an absolute image URL; 960px keeps the preview fast.
  const image = `${base}/api/image/${p.id}?w=960`;
  return {
    title,
    description,
    metadataBase: new URL(base),
    openGraph: { type: "website", title, description, url: `${base}/shop/${p.id}`, siteName: "आवाज़ दुकान · Awaaz Dukaan", images: [{ url: image, width: 960, alt: p.listing.title_en }] },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}

export default async function ShopPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isSafeId(id)) notFound();
  const store = getStore();
  const p = await store.getProduct(id);
  if (!p || p.status !== "published") notFound();
  const artisan = await store.getArtisan(p.artisanId);
  if (!artisan) notFound();

  const base = await baseUrl();
  const verifyUrl = `${base}/verify/${p.id}`;
  const [qr, v] = await Promise.all([QRCode.toString(verifyUrl, { type: "svg", margin: 1, width: 180 }), verifyStored(p)]);
  const orderText = `नमस्ते ${artisan.name}, मुझे "${p.listing.title_hi}" (₹${p.listing.priceInr}) ऑर्डर करना है।\n${base}/shop/${p.id}`;
  const wa = `https://wa.me/${artisan.phone}?text=${encodeURIComponent(orderText)}`;
  const tampered = v?.status === "tampered";
  const upi = artisan.upiId
    ? upiLink({ upiId: artisan.upiId, name: artisan.name, amount: p.listing.priceInr, note: `Order ${p.id}` })
    : null;
  const upiQr = upi ? await QRCode.toString(upi, { type: "svg", margin: 1, width: 160 }) : null;

  return (
    <article className="space-y-6">
      {tampered && (
        <div role="alert" className="rounded-2xl bg-bad-soft p-4 font-semibold text-bad">
          Warning: this listing failed its authenticity check. Do not rely on it.{" "}
          <Link href={`/verify/${p.id}`} className="underline">See details</Link>
        </div>
      )}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/api/image/${p.id}?w=960`} srcSet={`/api/image/${p.id}?w=640 640w, /api/image/${p.id}?w=960 960w, /api/image/${p.id}?w=1280 1280w`} sizes="(min-width: 768px) 768px, 100vw" alt={p.listing.title_en} className="max-h-[28rem] w-full rounded-3xl object-cover" />

      <header>
        <h1 className="text-3xl font-bold">{p.listing.title_hi}</h1>
        <p className="text-lg text-muted">{p.listing.title_en}</p>
        <p className="mt-2 text-3xl font-bold text-clay">₹{p.listing.priceInr.toLocaleString("en-IN")}</p>
        {p.reviewStatus === "needs_review" && (
          <p className="mt-2 inline-block rounded-full bg-sand px-3 py-1 text-sm font-semibold text-ink">
            सहकारी समिति की समीक्षा जारी · Awaiting cooperative review
          </p>
        )}
      </header>

      <Link
        href={`/checkout/${p.id}`}
        className="flex min-h-14 flex-col items-center justify-center rounded-full bg-clay px-6 py-2 text-lg font-bold leading-tight text-white hover:bg-clay-dark"
      >
        <span>अभी ख़रीदिए</span>
        <span className="text-sm font-medium opacity-90">Buy now · order tracking and complaint support</span>
      </Link>

      <TapLink
        productId={p.id}
        artisanId={artisan.id}
        href={wa}
        className="flex min-h-14 flex-col items-center justify-center rounded-full bg-leaf px-6 py-2 text-lg font-bold leading-tight text-white"
      >
        <span>WhatsApp पर ऑर्डर कीजिए</span>
        <span className="text-sm font-medium opacity-90">Order on WhatsApp</span>
      </TapLink>

      {upi && upiQr && (
        <details className="group rounded-3xl border border-line bg-white p-4">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 font-bold">
            <span>UPI से भुगतान · Pay by UPI</span>
            <span className="rounded-full bg-indigo-deep px-4 py-2 text-sm text-white group-open:hidden">₹{p.listing.priceInr.toLocaleString("en-IN")} · दीजिए</span>
          </summary>
          <div className="mt-3 flex items-center gap-4">
            <div className="h-[110px] w-[110px] shrink-0 [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: upiQr }} />
            <div className="space-y-2 text-sm">
              <p className="text-muted">पहले WhatsApp पर ऑर्डर पक्का कीजिए, फिर भुगतान कीजिए। Confirm the order on WhatsApp first, then pay. Payment goes straight to the artisan.</p>
              <p className="text-xs text-muted">भुगतान यहाँ से करने पर ऑर्डर ट्रैकिंग और ख़रीदार सुरक्षा केंद्र लागू नहीं होते। ट्रैक होने वाले ऑर्डर के लिए “अभी ख़रीदिए” चुनिए। Paying here is outside checkout: it is not tracked and the Buyer Protection Centre cannot follow it. Use “Buy now” for a tracked order.</p>
              <a href={upi} className="inline-flex min-h-12 items-center rounded-full bg-indigo-deep px-5 font-bold text-white">
                ₹{p.listing.priceInr.toLocaleString("en-IN")} UPI से दीजिए
              </a>
              <p className="break-all text-xs text-muted">UPI ID: {artisan.upiId} · दूसरे फ़ोन से स्कैन कीजिए · scan from another phone</p>
            </div>
          </div>
        </details>
      )}

      <section className="space-y-3">
        <p className="whitespace-pre-wrap text-lg leading-relaxed">{p.listing.description_hi}</p>
        {!/[\u0900-\u097F]/.test(p.listing.description_en) && (
          <p className="whitespace-pre-wrap leading-relaxed text-muted">{p.listing.description_en}</p>
        )}
      </section>

      <section className="rounded-3xl border border-line bg-white p-4">
        <div className="flex items-center gap-4">
          <div className="h-[110px] w-[110px] shrink-0 sm:h-[140px] sm:w-[140px] [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: qr }} />
          <div className="space-y-1 text-sm">
            <p className={`inline-block rounded-full px-3 py-1 font-bold ${tampered ? "bg-bad-soft text-bad" : "bg-leaf-soft text-leaf"}`}>
              {tampered ? "✗ Tampered" : "✓ Verified record"}
            </p>
            <p><strong>{artisan.name}</strong> · {artisan.district}</p>
            <p className="text-muted">{artisan.craft}</p>
            <p className="text-muted">
              {artisan.verified ? "Identity confirmed by a cooperative / officer" : "Artisan identity not yet confirmed"}
            </p>
            <Link href={`/verify/${p.id}`} className="font-semibold text-indigo-deep underline">Scan or open proof →</Link>
            {(p.history?.length ?? 0) > 0 && <p className="text-xs text-muted">Edited {p.history!.length}× · history kept in the proof</p>}
          </div>
        </div>
      </section>

      <ReportButton productId={p.id} />
      <ShopTracker productId={p.id} artisanId={artisan.id} />

      <OwnerControls productId={p.id} artisanId={artisan.id} listing={p.listing} upiId={artisan.upiId ?? ""} />

      <Link href={`/s/${artisan.id}`} className="block text-center font-semibold text-indigo-deep underline">
        {artisan.name} की और चीज़ें · More from this artisan
      </Link>
    </article>
  );
}
