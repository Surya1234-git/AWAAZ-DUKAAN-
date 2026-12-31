import Link from "next/link";
import { notFound } from "next/navigation";
import { getStore, isSafeId } from "@/lib/store";
import { tamperDemoEnabled } from "@/lib/server";
import { verifyStored } from "@/lib/verify";
import { hashListing, keyId, sha256Hex } from "@/lib/crypto";
import TamperPanel from "@/components/TamperPanel";

export const dynamic = "force-dynamic";

export default async function VerifyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ present?: string }> }) {
  const { id } = await params;
  // Presenter mode (?present=1) is for the live demo only: it shows the attack buttons and the exact mismatch table.
  const present = (await searchParams).present === "1" && tamperDemoEnabled();
  if (!isSafeId(id)) notFound();
  const p = await getStore().getProduct(id);
  if (!p || p.status !== "published" || !p.record) notFound();
  const v = await verifyStored(p);
  if (!v) notFound();
  const ok = v.status === "verified";
  const r = p.record;

  const rows: [string, string][] = [
    ["Product", r.title],
    ["Artisan ID", `${r.artisanId}${r.artisanVerified ? " (identity verified)" : " (identity not verified)"}`],
    ["Artisan", r.artisanName],
    ["District", r.district],
    ["Craft", r.craft],
    ["Price", `₹${r.priceInr.toLocaleString("en-IN")}`],
    ["Signed on", new Date(r.signedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) + " IST"],
  ];
  // What exactly does not match? Only things we can know for certain: the signed hashes versus what is stored now.
  const mismatches: [string, string, string][] = [];
  if (!ok) {
    const img = await getStore().getImage(p.id);
    const nowPhoto = img ? sha256Hex(new Uint8Array(img.bytes)) : "(photo missing)";
    if (nowPhoto !== r.photoHash) mismatches.push(["Photo", `signed ${r.photoHash.slice(0, 16)}…`, `now ${nowPhoto.slice(0, 16)}…`]);
    const nowListing = hashListing(p.listing);
    if (nowListing !== r.listingHash) mismatches.push(["Listing text and price", `signed ${r.listingHash.slice(0, 16)}…`, `now ${nowListing.slice(0, 16)}…`]);
    if (!v.checks.signature) mismatches.push(["Signed record", "signature was made by the platform key", "record was changed after signing"]);
    if (p.demo?.originalPrice !== undefined) mismatches.unshift(["Price (demo snapshot)", `₹${p.demo.originalPrice.toLocaleString("en-IN")}`, `₹${p.listing.priceInr.toLocaleString("en-IN")}`]);
  }
  const technical: [string, string][] = [
    ["Photo hash (SHA-256)", r.photoHash],
    ["Listing hash (SHA-256)", r.listingHash],
    ["Signature (Ed25519)", p.signature ?? ""],
    ["Public key id", keyId(v.publicKey)],
  ];
  const checks: [string, boolean][] = [
    ["Signature matches the signed record", v.checks.signature],
    ["Photo matches the signed photo hash", v.checks.photo],
    ["Listing text and price match what was signed", v.checks.listing],
    ...((p.history?.length ?? 0) > 0 ? ([["Edit history is complete and unbroken", v.checks.history]] as [string, boolean][]) : []),
  ];

  return (
    <div className="space-y-6">
      {present && <TamperPanel id={p.id} tampered={!ok} />}
      <div
        role="status"
        className={`rounded-3xl p-6 text-center ${ok ? "bg-leaf-soft text-leaf" : "bg-bad-soft text-bad"}`}
      >
        <div className="text-6xl" aria-hidden>{ok ? "✓" : "✗"}</div>
        <h1 className="mt-2 text-3xl font-bold">{ok ? "Verified · सत्यापित" : "Tampered · छेड़छाड़"}</h1>
        <p className="mt-1">
          {ok
            ? "This record is exactly what the artisan published. Nothing was changed after signing."
            : "This record no longer matches what was signed. Do not trust this listing."}
        </p>
      </div>

      <ul className="space-y-2">
        {checks.map(([label, pass]) => (
          <li key={label} className="flex items-center gap-3 rounded-xl border border-line bg-white p-3">
            <span className={`flex h-7 w-7 items-center justify-center rounded-full font-bold ${pass ? "bg-leaf-soft text-leaf" : "bg-bad-soft text-bad"}`} aria-hidden>
              {pass ? "✓" : "✗"}
            </span>
            <span>{label}</span>
            <span className="sr-only">{pass ? "passed" : "failed"}</span>
          </li>
        ))}
      </ul>

      {!ok && mismatches.length > 0 && (
        <section className="overflow-hidden rounded-2xl border-2 border-bad bg-white" aria-label="What does not match">
          <h2 className="bg-bad-soft px-4 py-2 font-bold text-bad">What does not match</h2>
          <ul className="divide-y divide-line text-sm">
            {mismatches.map(([what, signed, now]) => (
              <li key={what} className="grid gap-1 px-4 py-3 sm:grid-cols-3">
                <span className="font-semibold">{what}</span>
                <span className="text-muted">{signed}</span>
                <span className="font-semibold text-bad">{now}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="rounded-2xl border border-line bg-white p-4 text-sm">
        <h2 className="mb-2 font-bold">What this proves</h2>
        <p><strong>Proves:</strong> the product record, photo and price are unchanged since the artisan published them, and the platform signed them.</p>
        <p className="mt-1"><strong>Does not prove:</strong> that the item is handmade. That is covered by the artisan identity check by a cooperative or officer and the craft review.</p>
        {p.reviewStatus === "needs_review" && (
          <p className="mt-2 rounded-lg bg-sand p-2 text-ink">Awaiting cooperative craft review.</p>
        )}
      </section>

      <section className="overflow-hidden rounded-2xl border border-line bg-white">
        <h2 className="border-b border-line bg-sand px-4 py-2 font-bold">{ok ? "Signed record" : "Current record (changed after signing)"}</h2>
        <dl className="divide-y divide-line text-sm">
          {rows.map(([k, val]) => (
            <div key={k} className="grid gap-1 px-4 py-2 sm:grid-cols-3">
              <dt className="font-semibold text-muted">{k}</dt>
              <dd className="break-all sm:col-span-2">{val}</dd>
            </div>
          ))}
        </dl>
        <details className="border-t border-line">
          <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-indigo-deep">For technical reviewers: hashes, signature, key</summary>
          <dl className="divide-y divide-line text-sm">
            {technical.map(([k, val]) => (
              <div key={k} className="grid gap-1 px-4 py-2 sm:grid-cols-3">
                <dt className="font-semibold text-muted">{k}</dt>
                <dd className="break-all font-mono text-xs sm:col-span-2">{val}</dd>
              </div>
            ))}
          </dl>
        </details>
      </section>

      {v.chain.versions.length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-line bg-white">
          <h2 className="border-b border-line bg-sand px-4 py-2 font-bold">Edit history ({v.chain.versions.length} earlier {v.chain.versions.length === 1 ? "version" : "versions"})</h2>
          <ol className="divide-y divide-line text-sm">
            {v.chain.versions.map((h, i) => (
              <li key={i} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                <span>
                  <strong>Version {i + 1}</strong> · {h.title} · ₹{h.priceInr.toLocaleString("en-IN")}
                  <span className="block text-xs text-muted">{new Date(h.signedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST</span>
                </span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${h.signatureOk && h.listingOk ? "bg-leaf-soft text-leaf" : "bg-bad-soft text-bad"}`}>
                  {h.signatureOk && h.listingOk ? "✓ signed" : "✗ invalid"}
                </span>
              </li>
            ))}
            <li className="px-4 py-2 text-xs text-muted">The current version above links to these by the hash of each earlier signature, so removing or reordering a version is detected.</li>
          </ol>
        </section>
      )}

      <p className="text-sm text-muted">
        Check it yourself with any Ed25519 tool: <Link className="font-semibold text-indigo-deep underline" href={`/api/verify/${p.id}`}>open the proof bundle (JSON)</Link>.
      </p>
      <Link href={`/certificate/${p.id}`} className="flex min-h-12 items-center justify-center rounded-full border border-line bg-white px-5 font-semibold text-indigo-deep">🖨 Printable certificate · प्रमाणपत्र छापिए</Link>
      <Link href={`/shop/${p.id}`} className="block text-center font-semibold text-indigo-deep underline">← Back to product</Link>

    </div>
  );
}
