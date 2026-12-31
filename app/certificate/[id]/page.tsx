import Link from "next/link";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import PrintButton from "@/components/PrintButton";
import { keyId } from "@/lib/crypto";
import { baseUrl } from "@/lib/server";
import { getStore, isSafeId } from "@/lib/store";
import { verifyStored } from "@/lib/verify";

export const dynamic = "force-dynamic";
export const metadata = { title: "Signed record certificate · Awaaz Dukaan", robots: { index: false } };

// A printable record of what the platform signed for this product, with a QR to the live check. It is a summary of the signed
// record, not a separate claim: the live verification at the QR is the authority, and the certificate says so.
export default async function Certificate({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isSafeId(id)) notFound();
  const store = getStore();
  const p = await store.getProduct(id);
  if (!p || p.status !== "published" || !p.record || !p.signature) notFound();
  const v = await verifyStored(p);
  if (!v) notFound();
  const ok = v.status === "verified";
  const r = p.record;
  const base = await baseUrl();
  const verifyUrl = `${base}/verify/${p.id}`;
  const qr = await QRCode.toString(verifyUrl, { type: "svg", margin: 0, width: 200, errorCorrectionLevel: "M" });
  const edits = p.history?.length ?? 0;
  const rows: [string, string][] = [
    ["Product", `${p.listing.title_hi} · ${p.listing.title_en}`],
    ["Price when signed", `₹${r.priceInr.toLocaleString("en-IN")}`],
    ["Artisan", `${r.artisanName} (${r.artisanId})`],
    ["Identity check by a cooperative", r.artisanVerified ? "Yes, at the time of signing" : "Not verified at the time of signing"],
    ["District · Craft", `${r.district} · ${r.craft}`],
    ["Signed on", `${new Date(r.signedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST`],
    ["Edits since first publishing", edits === 0 ? "None" : `${edits} (every earlier version is kept in the proof)`],
    ["Product ID", p.id],
    ["Signing key id", keyId(v.publicKey)],
    ["Signature (start)", `${p.signature.slice(0, 32)}…`],
  ];

  return (
    <div className="space-y-5">
      <div className="no-print space-y-3">
        <h1 className="text-2xl font-bold">प्रमाणपत्र · Signed record certificate</h1>
        <p className="text-sm text-muted">Print this or use Print, then Save as PDF. Anyone can scan the QR code to check it live.</p>
        <div className="flex flex-wrap gap-2">
          <PrintButton label="Print / Save as PDF" />
          <Link href={`/verify/${p.id}`} className="inline-flex min-h-12 items-center rounded-full border border-line bg-white px-5 font-semibold">Open live check</Link>
        </div>
      </div>

      <article className="space-y-4 rounded-2xl border-2 border-ink bg-white p-5" aria-label="Signed record certificate">
        <header className="flex items-start justify-between gap-4 border-b border-ink pb-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-muted">आवाज़ दुकान · Awaaz Dukaan</p>
            <h2 className="text-xl font-bold">हस्ताक्षरित उत्पाद रिकॉर्ड · Signed product record</h2>
          </div>
          <div className="h-[3.4cm] w-[3.4cm] shrink-0 [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: qr }} />
        </header>

        {ok ? (
          <p className="rounded-xl bg-leaf-soft p-3 font-semibold text-leaf">✓ Verified when this page was generated: record, photo and listing match what was signed.</p>
        ) : (
          <p role="alert" className="rounded-xl bg-bad-soft p-3 font-bold text-bad">✗ This record does NOT verify. It has changed since it was signed. Do not rely on this printout.</p>
        )}

        <div className="flex gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/image/${p.id}?w=480`} alt={p.listing.title_en} className="h-32 w-32 shrink-0 rounded-lg object-cover" />
          <dl className="min-w-0 flex-1 divide-y divide-line text-sm">
            {rows.map(([k, val]) => (
              <div key={k} className="grid gap-0.5 py-1.5 sm:grid-cols-3">
                <dt className="font-semibold text-muted">{k}</dt>
                <dd className="break-words sm:col-span-2">{val}</dd>
              </div>
            ))}
          </dl>
        </div>

        <section className="space-y-1 border-t border-ink pt-3 text-sm">
          <p><strong>What this shows:</strong> the platform signed this product record, photo and price, and nothing has been changed since.</p>
          <p><strong>What it does not show:</strong> that the item is handmade or that its maker is who they say. That rests on the cooperative identity check and craft review, shown above.</p>
          <p className="break-all text-xs text-muted">Check it live: {verifyUrl}</p>
        </section>
      </article>
    </div>
  );
}
