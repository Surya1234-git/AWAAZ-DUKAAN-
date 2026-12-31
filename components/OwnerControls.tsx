"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type Listing = { title_hi: string; title_en: string; description_hi: string; description_en: string; priceInr: number };
type Profile = { id: string; token: string };

const field = "w-full rounded-xl border border-line bg-white px-4 py-3 text-base";
const lbl = "mb-1 block text-sm font-semibold";
const btn = "inline-flex min-h-12 items-center justify-center rounded-full px-5 font-semibold";

/** Shown only to the artisan who owns this shop (their secret token is in this browser). Everyone else sees nothing. */
export default function OwnerControls({ productId, artisanId, listing, upiId }: { productId: string; artisanId: string; listing: Listing; upiId: string }) {
  const router = useRouter();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<Listing>(listing);
  const [upi, setUpi] = useState(upiId);
  const [busy, setBusy] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const [permanent, setPermanent] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    try {
      const p = JSON.parse(localStorage.getItem("awaaz.profile") || "null");
      if (p?.id === artisanId && p?.token) setProfile(p);
    } catch {
      /* no profile on this device */
    }
  }, [artisanId]);

  if (!profile) return null;
  const headers = { "content-type": "application/json", "x-artisan-id": profile.id, "x-artisan-token": profile.token };
  const set = (k: keyof Listing, v: string) => setEdit((e) => ({ ...e, [k]: k === "priceInr" ? Math.max(0, Math.round(Number(v) || 0)) : v }));

  async function save() {
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const r1 = await fetch(`/api/product/${productId}`, { method: "PATCH", headers, body: JSON.stringify({ listing: edit }) });
      if (!r1.ok) {
        setErr(r1.status === 409 ? "Restore the tamper demo first." : "Could not save. Check all fields and the price.");
        return;
      }
      if (upi.trim() !== upiId) {
        const r2 = await fetch("/api/artisans", { method: "PATCH", headers, body: JSON.stringify({ upiId: upi.trim() }) });
        if (!r2.ok) {
          setErr("Listing saved, but the UPI ID looks invalid (example: name@okaxis).");
          return;
        }
      }
      setMsg("सहेज लिया · Saved and re-signed");
      setOpen(false);
      router.refresh();
    } catch {
      setErr("No network. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function unpublish(permanent = false) {
    setBusy(true);
    try {
      const r = await fetch(`/api/product/${productId}${permanent ? "?permanent=1" : ""}`, { method: "DELETE", headers });
      if (r.ok) router.push("/sell");
      else setErr("Could not remove. Try again.");
    } catch {
      setErr("No network. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-3xl border-2 border-dashed border-clay p-4" aria-label="Owner controls">
      <p className="text-sm font-semibold text-clay">यह आपकी दुकान है · This is your shop (only you see this)</p>
      {msg && <p role="status" className="rounded-xl bg-leaf-soft p-3 text-sm text-leaf">{msg}</p>}
      {!open ? (
        <div className="flex flex-wrap gap-2">
          <button className={`${btn} bg-clay text-white`} onClick={() => setOpen(true)}>बदलिए · Edit</button>
          <a className={`${btn} border border-line bg-white`} href={`/tag/${productId}`}>🏷 हैंगटैग छापिए · Print hangtag</a>
          <a className={`${btn} border border-line bg-white`} href="/dashboard">मेरी दुकान · Dashboard</a>
        </div>
      ) : (
        <div className="space-y-3">
          {(
            [["title_hi", "शीर्षक (हिन्दी)", 1], ["title_en", "Title (English)", 1], ["description_hi", "विवरण (हिन्दी)", 4], ["description_en", "Description (English)", 4]] as const
          ).map(([k, l, rows]) => (
            <div key={k}>
              <label className={lbl} htmlFor={`o-${k}`}>{l}</label>
              {rows === 1 ? (
                <input id={`o-${k}`} className={field} maxLength={120} value={edit[k]} onChange={(e) => set(k, e.target.value)} />
              ) : (
                <textarea id={`o-${k}`} className={field} rows={rows} maxLength={1200} value={edit[k]} onChange={(e) => set(k, e.target.value)} />
              )}
            </div>
          ))}
          <div>
            <label className={lbl} htmlFor="o-price">कीमत ₹ · Price</label>
            <input id="o-price" className={field} inputMode="numeric" value={edit.priceInr || ""} onChange={(e) => set("priceInr", e.target.value)} />
          </div>
          <div>
            <label className={lbl} htmlFor="o-upi">UPI ID (वैकल्पिक · optional, दुकान पर दिखेगा · shown publicly)</label>
            <input id="o-upi" className={field} placeholder="name@okaxis" value={upi} onChange={(e) => setUpi(e.target.value)} autoCapitalize="none" />
          </div>
          <p className="text-xs text-muted">Saving signs a new proof. The old signature stops being valid, the verify page always shows the latest.</p>
          {err && <p role="alert" className="rounded-xl bg-bad-soft p-3 text-sm text-bad">{err}</p>}
          <div className="flex flex-wrap gap-2">
            <button className={`${btn} bg-clay text-white disabled:opacity-50`} disabled={busy} onClick={save}>{busy ? "…" : "सहेजिए · Save"}</button>
            <button className={`${btn} border border-line bg-white`} disabled={busy} onClick={() => { setOpen(false); setEdit(listing); setUpi(upiId); setErr(""); }}>रद्द · Cancel</button>
          </div>
        </div>
      )}
      <div className="border-t border-line pt-3">
        {!confirmDel ? (
          <div className="flex flex-wrap gap-4">
            <button className="text-sm font-semibold text-bad underline" onClick={() => { setPermanent(false); setConfirmDel(true); }}>दुकान से हटाइए · Unpublish</button>
            <button className="text-sm font-semibold text-bad underline" onClick={() => { setPermanent(true); setConfirmDel(true); }}>सदा के लिए मिटाइए · Delete permanently</button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm">{permanent ? "पक्का मिटाना है? Photo, proof and history are erased for good." : "पक्का हटाना है? Link and QR will stop working (kept privately 30 days)."}</span>
            <button className={`${btn} bg-bad text-white disabled:opacity-50`} disabled={busy} onClick={() => unpublish(permanent)}>हाँ, हटाइए · Yes, remove</button>
            <button className={`${btn} border border-line bg-white`} onClick={() => setConfirmDel(false)}>नहीं · No</button>
          </div>
        )}
      </div>
      {!open && err && <p role="alert" className="rounded-xl bg-bad-soft p-3 text-sm text-bad">{err}</p>}
    </section>
  );
}
