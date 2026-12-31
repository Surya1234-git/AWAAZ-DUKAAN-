"use client";
import CommerceSummary from "@/components/commerce/CommerceSummary";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

type Profile = { id: string; token: string; name: string };
type Item = { id: string; title_hi: string; title_en: string; priceInr: number; publishedAt?: string; reviewStatus: string; edits: number; views: number; taps: number };
type Data = {
  artisan: { id: string; name: string; district: string; craft: string; phone: string; verified: boolean; upiId: string };
  telegram: { enabled: boolean; linked: boolean; bot: string };
  products: Item[];
};

const btn = "inline-flex min-h-11 items-center justify-center rounded-full px-4 text-sm font-semibold";

export default function Dashboard() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [ready, setReady] = useState(false);
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const [confirm, setConfirm] = useState("");
  const [rid, setRid] = useState("");
  const [rcode, setRcode] = useState("");
  const [rerr, setRerr] = useState("");
  const [tg, setTg] = useState<{ code: string; deepLink: string | null } | null>(null);

  const headers = useCallback((p: Profile) => ({ "x-artisan-id": p.id, "x-artisan-token": p.token }), []);

  const load = useCallback(
    async (p: Profile) => {
      setErr("");
      try {
        const res = await fetch("/api/my/products", { headers: headers(p) });
        if (res.status === 401) return setErr("login");
        if (!res.ok) return setErr("error");
        setData(await res.json());
      } catch {
        setErr("network");
      }
    },
    [headers],
  );

  useEffect(() => {
    let p: Profile | null = null;
    try {
      p = JSON.parse(localStorage.getItem("awaaz.profile") || "null");
    } catch {
      /* no profile */
    }
    setProfile(p);
    setReady(true);
    if (p) load(p);
  }, [load]);

  async function recover(e: React.FormEvent) {
    e.preventDefault();
    setRerr("");
    const id = rid.trim().toUpperCase();
    const token = rcode.trim();
    const res = await fetch("/api/my/products", { headers: { "x-artisan-id": id, "x-artisan-token": token } }).catch(() => null);
    if (!res?.ok) return setRerr("ID या कोड ग़लत है · Wrong ID or code");
    const d = await res.json();
    const p = { id, token, name: d.artisan.name, district: d.artisan.district, craft: d.artisan.craft, phone: d.artisan.phone };
    try { localStorage.setItem("awaaz.profile", JSON.stringify(p)); } catch { /* storage blocked */ }
    setErr("");
    setProfile(p);
    setData(d);
  }

  async function unpublish(id: string) {
    if (!profile) return;
    await fetch(`/api/product/${id}`, { method: "DELETE", headers: headers(profile) });
    setConfirm("");
    load(profile);
  }
  async function connectTelegram() {
    if (!profile) return;
    const res = await fetch("/api/telegram/link", { method: "POST", headers: headers(profile) });
    if (res.ok) setTg(await res.json());
  }
  async function disconnectTelegram() {
    if (!profile) return;
    await fetch("/api/telegram/link", { method: "DELETE", headers: headers(profile) });
    setTg(null);
    load(profile);
  }

  if (!ready) return null;
  if (!profile || err === "login") {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold">मेरी दुकान · My dashboard</h1>
        <p className="text-muted">इस फ़ोन पर कोई खाता नहीं मिला। You are not signed in on this phone.</p>
        <Link href="/sell" className={`${btn} bg-clay text-white`}>अपनी दुकान बनाइए · Create your shop</Link>
        <form onSubmit={recover} className="space-y-3 rounded-2xl border border-line bg-white p-4">
          <h2 className="font-bold">फ़ोन खो गया? · Lost your phone or signed out?</h2>
          <p className="text-sm text-muted">अपनी सहकारी समिति से पहचान दिखाकर नया कोड लीजिए, फिर यहाँ डालिए. Ask your cooperative officer for a recovery code (after they check your identity), then enter it here.</p>
          <input aria-label="Artisan ID" className="w-full rounded-xl border border-line px-4 py-3" placeholder="ART-XXXXXX" value={rid} onChange={(e) => setRid(e.target.value)} autoCapitalize="characters" />
          <input aria-label="Recovery code" className="w-full rounded-xl border border-line px-4 py-3" placeholder="Recovery code · कोड" value={rcode} onChange={(e) => setRcode(e.target.value)} autoCapitalize="none" />
          {rerr && <p role="alert" className="text-sm text-bad">{rerr}</p>}
          <button className={`${btn} bg-indigo-deep text-white`}>साइन इन · Sign in</button>
        </form>
      </div>
    );
  }
  if (!data) return <p className="text-muted" role="status">{err ? "Could not load. Check your connection and reload." : "…"}</p>;

  const views = data.products.reduce((n, p) => n + p.views, 0);
  const taps = data.products.reduce((n, p) => n + p.taps, 0);
  const tile = "rounded-2xl border border-line bg-white p-3 text-center";

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold">नमस्ते, {data.artisan.name}</h1>
        <p className="text-sm text-muted">{data.artisan.craft} · {data.artisan.district} · {data.artisan.id}</p>
        <p className={`mt-2 inline-block rounded-full px-3 py-1 text-sm font-semibold ${data.artisan.verified ? "bg-leaf-soft text-leaf" : "bg-warn-soft text-warn"}`}>
          {data.artisan.verified ? "✓ पहचान सत्यापित · Identity verified" : "पहचान अभी सत्यापित नहीं · Identity not yet verified by your cooperative"}
        </p>
      </header>

      <div className="grid grid-cols-3 gap-3">
        <div className={tile}><div className="text-2xl font-bold text-clay">{data.products.length}</div><div className="text-xs text-muted">उत्पाद · Products</div></div>
        <div className={tile}><div className="text-2xl font-bold text-clay">{views}</div><div className="text-xs text-muted">देखा गया · Views</div></div>
        <div className={tile}><div className="text-2xl font-bold text-clay">{taps}</div><div className="text-xs text-muted">WhatsApp पूछताछ · Inquiries</div></div>
      </div>

      <CommerceSummary />

      <Link href="/sell" className={`${btn} w-full bg-clay py-3 text-base text-white`}>+ नया उत्पाद जोड़िए · Add a product</Link>

      <section>
        <h2 className="mb-2 text-lg font-bold">मेरे उत्पाद · My products</h2>
        <ul className="space-y-3">
          {data.products.map((p) => (
            <li key={p.id} className="space-y-2 rounded-2xl border border-line bg-white p-3">
              <div className="flex gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/image/${p.id}?w=240`} alt="" className="h-20 w-20 shrink-0 rounded-xl object-cover" />
                <div className="min-w-0">
                  <div className="font-semibold leading-snug">{p.title_hi}</div>
                  <div className="truncate text-sm text-muted">{p.title_en}</div>
                  <div className="font-bold text-clay">₹{p.priceInr.toLocaleString("en-IN")}</div>
                  <div className="text-xs text-muted">👁 {p.views} · 💬 {p.taps}{p.edits > 0 ? ` · ✎ ${p.edits} edits` : ""}{p.reviewStatus === "needs_review" ? " · ⚠ craft check pending" : ""}</div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link href={`/shop/${p.id}`} className={`${btn} bg-sand`}>खोलिए / बदलिए · Open & edit</Link>
                <Link href={`/tag/${p.id}`} className={`${btn} border border-line`}>🏷 हैंगटैग · Hangtag</Link>
                <Link href={`/certificate/${p.id}`} className={`${btn} border border-line`}>📄 प्रमाणपत्र · Certificate</Link>
                {confirm === p.id ? (
                  <>
                    <button className={`${btn} bg-bad text-white`} onClick={() => unpublish(p.id)}>हाँ, हटाइए · Yes</button>
                    <button className={`${btn} border border-line`} onClick={() => setConfirm("")}>नहीं · No</button>
                  </>
                ) : (
                  <button className={`${btn} text-bad underline`} onClick={() => setConfirm(p.id)}>हटाइए · Unpublish</button>
                )}
              </div>
            </li>
          ))}
          {data.products.length === 0 && <li className="rounded-2xl border border-dashed border-line p-5 text-muted">अभी कोई उत्पाद नहीं। No products yet.</li>}
        </ul>
      </section>

      {data.telegram.enabled && (
        <section className="space-y-2 rounded-2xl border border-line bg-white p-4">
          <h2 className="font-bold">Telegram से दुकान बनाइए · Create products from Telegram</h2>
          {data.telegram.linked ? (
            <>
              <p className="text-sm text-leaf">✓ जुड़ा हुआ है। बॉट को फ़ोटो और आवाज़ संदेश भेजिए। Connected: send the bot a photo and a voice note.</p>
              <button className={`${btn} border border-line`} onClick={disconnectTelegram}>Disconnect</button>
            </>
          ) : tg ? (
            <div className="space-y-2 text-sm">
              <p>यह कोड बॉट को भेजिए (15 मिनट में बदल जाएगा) · Send this code to the bot (valid 15 min):</p>
              <p className="rounded-xl bg-sand p-3 text-center text-2xl font-bold tracking-widest">/start {tg.code}</p>
              {tg.deepLink && <a className={`${btn} bg-indigo-deep text-white`} href={tg.deepLink} target="_blank" rel="noreferrer">Telegram खोलिए · Open Telegram</a>}
            </div>
          ) : (
            <>
              <p className="text-sm text-muted">फ़ोटो + आवाज़ भेजिए, लिस्टिंग तैयार मिलेगी। Send a photo and a voice note, get the listing back. Nothing goes public until you press Publish.</p>
              <button className={`${btn} bg-indigo-deep text-white`} onClick={connectTelegram}>Telegram जोड़िए · Connect Telegram</button>
            </>
          )}
        </section>
      )}

      <p className="text-center text-sm"><Link href={`/s/${data.artisan.id}`} className="font-semibold text-indigo-deep underline">मेरा सार्वजनिक पन्ना · My public storefront</Link></p>
    </div>
  );
}
