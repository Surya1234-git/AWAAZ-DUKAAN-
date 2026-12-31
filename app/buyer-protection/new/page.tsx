"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import GovHelp from "@/components/commerce/GovHelp";
import { Alert, Back, BuyerGate, Skeleton, btnGhost, btnPrimary, card, input, useL } from "@/components/commerce/kit";
import { api } from "@/lib/commerce/client";
import { CATEGORIES, EVIDENCE_LABELS, isCategory } from "@/lib/commerce/complaintConfig";
import type { ComplaintCategory, EvidenceKind } from "@/lib/commerce/types";

type OrderRow = { id: string; title_en: string; title_hi: string; totalPaise: number; status: string };
type Pending = { file: File; kind: EvidenceKind };
const MAX = 5 * 1024 * 1024;
const OK_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const today = () => new Date().toISOString().slice(0, 10);

export default function NewComplaint() {
  const L = useL();
  return (
    <div className="space-y-4">
      <Back href="/buyer-protection" label={L("ख़रीदार सुरक्षा केंद्र", "Buyer Protection Centre")} />
      <h1 className="text-2xl font-bold">{L("शिकायत दर्ज कीजिए", "Raise a complaint")}</h1>
      <BuyerGate>{() => <Suspense fallback={<Skeleton />}><Form /></Suspense>}</BuyerGate>
    </div>
  );
}

function Form() {
  const L = useL();
  const sp = useSearchParams();
  const router = useRouter();
  const [orders, setOrders] = useState<OrderRow[] | null>(null);
  const qc = sp.get("category") ?? "";
  const [cat, setCat] = useState<ComplaintCategory | "">(isCategory(qc) ? qc : "");
  const [orderId, setOrderId] = useState(sp.get("order") ?? "");
  const [summary, setSummary] = useState("");
  const [details, setDetails] = useState("");
  const [date, setDate] = useState(today());
  const [amount, setAmount] = useState("");
  const [want, setWant] = useState("refund");
  const [ans, setAns] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Pending[]>([]);
  const [fileErr, setFileErr] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ id: string; failed: string[] } | null>(null);

  useEffect(() => { api<{ orders: OrderRow[] }>("/api/orders").then((r) => setOrders(r.ok ? r.data.orders : [])); }, []);
  useEffect(() => { // prefill the amount from the chosen order
    const o = orders?.find((x) => x.id === orderId);
    if (o && !amount) setAmount(String(o.totalPaise / 100));
  }, [orderId, orders, amount]);

  const def = cat ? CATEGORIES[cat] : null;

  function addFiles(list: FileList | null, kind: EvidenceKind) {
    setFileErr("");
    const next = [...files];
    for (const f of Array.from(list ?? [])) {
      if (!OK_TYPES.includes(f.type)) { setFileErr(L(`${f.name}: सिर्फ़ JPG, PNG, WebP या PDF चलेगा`, `${f.name}: only JPG, PNG, WebP or PDF files are accepted`)); continue; }
      if (f.size > MAX) { setFileErr(L(`${f.name}: 5 MB से बड़ी है`, `${f.name}: larger than 5 MB`)); continue; }
      if (next.length >= 10) { setFileErr(L("एक बार में 10 फ़ाइलें तक", "At most 10 files at a time")); break; }
      next.push({ file: f, kind });
    }
    setFiles(next);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (!cat || !def) return setErr(L("पहले समस्या की श्रेणी चुनिए", "Choose what went wrong first"));
    if (def.needsOrder && !orderId) return setErr(L("वह ऑर्डर चुनिए जिसके बारे में शिकायत है", "Choose the order this is about"));
    setBusy(true);
    const r = await api<{ complaintId: string }>("/api/complaints", { method: "POST", body: { orderId: orderId || undefined, category: cat, summary, details, incidentDate: date, amountRupees: Number(amount || 0), desiredResolution: want, answers: ans, transactionRef: ans.utr } });
    if (!r.ok) {
      setBusy(false);
      const msg: Record<string, string> = { duplicate_complaint: r.data.message ?? "", not_eligible: r.data.message ?? "", summary_required: L("छोटा सारांश लिखिए", "Add a short summary"), details_required: L("थोड़ा और विस्तार से बताइए", "Please explain in a little more detail"), invalid_date: L("घटना की तारीख़ सही डालिए", "Enter the date it happened"), answer_required: r.data.message ?? "", rate_limited: L("थोड़ी देर बाद कोशिश कीजिए", "Please try again shortly") };
      return setErr(msg[r.data.error ?? ""] || r.data.message || L("शिकायत दर्ज नहीं हो सकी", "Could not submit the complaint"));
    }
    const id = r.data.complaintId;
    const failed: string[] = [];
    for (const p of files) { // evidence is stored privately, one file per request
      const fd = new FormData();
      fd.append("file", p.file);
      fd.append("kind", p.kind);
      const u = await api(`/api/complaints/${id}/evidence`, { form: fd });
      if (!u.ok) failed.push(p.file.name);
    }
    setBusy(false);
    setDone({ id, failed });
  }

  if (done) {
    return (
      <div className="space-y-4">
        <div className={`${card} space-y-2 border-leaf text-center`}>
          <div className="text-4xl" aria-hidden>✅</div>
          <h2 className="text-xl font-bold">{L("शिकायत दर्ज हो गई", "Your complaint is registered")}</h2>
          <p className="text-sm text-muted">{L("शिकायत ID", "Complaint ID")}</p>
          <p className="select-all text-2xl font-bold tracking-wide text-clay">{done.id}</p>
          <p className="text-sm text-muted">{L("इसे संभालकर रखिए। हम आपको हर बदलाव की सूचना देंगे।", "Keep this safe. We will notify you of every update.")}</p>
        </div>
        {done.failed.length > 0 && <Alert tone="warn">{L("ये फ़ाइलें अपलोड नहीं हुईं, शिकायत पेज से फिर जोड़िए: ", "These files did not upload; add them again from the complaint page: ")}{done.failed.join(", ")}</Alert>}
        <div className="flex gap-2"><button className={`${btnPrimary} flex-1`} onClick={() => router.push(`/complaints/${done.id}`)}>{L("शिकायत देखिए", "View complaint")}</button><Link href="/my-orders" className={`${btnGhost} flex-1`}>{L("मेरे ऑर्डर", "My orders")}</Link></div>
        {cat === "suspected_fraud" || ans.unauthorised === "yes" ? <GovHelp highlight={3} /> : null}
      </div>
    );
  }

  const label = (t: string) => <span className="text-sm font-semibold">{t}</span>;
  return (
    <form onSubmit={submit} className="space-y-4">
      <section className={`${card} space-y-2`}>
        {label(L("क्या समस्या है?", "What went wrong?"))}
        <select className={input} value={cat} onChange={(e) => { setCat(e.target.value as ComplaintCategory); setAns({}); }} required>
          <option value="">{L("श्रेणी चुनिए", "Choose a category")}</option>
          {(Object.keys(CATEGORIES) as ComplaintCategory[]).map((c) => <option key={c} value={c}>{L(CATEGORIES[c].hi, CATEGORIES[c].en)}</option>)}
        </select>
        {def && <p className="text-sm text-muted">{def.blurb.en}</p>}
      </section>

      {cat === "suspected_fraud" && <Alert tone="warn">{L("अगर बिना अनुमति पैसे कटे हैं, तो पहले बैंक को बताइए और 1930 पर कॉल कीजिए। फिर यहाँ शिकायत दर्ज कीजिए।", "If money left your account without your approval, tell your bank first and call 1930. Then raise your complaint here.")} <Link href="/government-help" className="font-bold underline">{L("आधिकारिक संपर्क", "Official contacts")}</Link></Alert>}

      {def && <>
        <section className={`${card} space-y-2`}>
          {label(def.needsOrder ? L("कौन-सा ऑर्डर?", "Which order?") : L("ऑर्डर (अगर लागू हो)", "Order (if it applies)"))}
          {!orders ? <Skeleton rows={1} /> : (
            <select className={input} value={orderId} onChange={(e) => setOrderId(e.target.value)} required={def.needsOrder}>
              <option value="">{def.needsOrder ? L("ऑर्डर चुनिए", "Choose an order") : L("कोई नहीं / पता नहीं", "None / not sure")}</option>
              {orders.filter((o) => cat === "payment_not_confirmed" || o.status !== "pending_payment").map((o) => <option key={o.id} value={o.id}>{o.id} · {L(o.title_hi, o.title_en)} · ₹{o.totalPaise / 100}</option>)}
            </select>
          )}
          {orderId && <Link className="text-xs underline" href={`/my-orders/${orderId}`} target="_blank">{L("ऑर्डर देखिए", "View this order")}</Link>}
        </section>

        <section className={`${card} space-y-3`}>
          <label className="block">{label(L("छोटा सारांश", "Short summary"))}<input className={`${input} mt-1`} value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={120} required placeholder={L("जैसे: डिब्बा टूटा मिला", "e.g. The pot arrived broken")} /></label>
          <label className="block">{label(L("पूरी जानकारी", "What happened, in detail"))}<textarea className={`${input} mt-1 min-h-32`} value={details} onChange={(e) => setDetails(e.target.value)} maxLength={3000} required /></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">{label(L("घटना की तारीख़", "Date it happened"))}<input type="date" className={`${input} mt-1`} value={date} max={today()} onChange={(e) => setDate(e.target.value)} required /></label>
            <label className="block">{label(L("शामिल रक़म (₹)", "Amount involved (₹)"))}<input className={`${input} mt-1`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} /></label>
          </div>
        </section>

        {def.questions.length > 0 && (
          <section className={`${card} space-y-3`}>
            <h2 className="font-bold">{L("कुछ सवाल", "A few questions")}</h2>
            {def.questions.map((q) => (
              <div key={q.id}>
                {label(L(q.hi, q.en) + (q.required ? " *" : ""))}
                {q.type === "yesno" ? (
                  <div className="mt-1 flex gap-2" role="radiogroup">{(["yes", "no"] as const).map((v) => <button type="button" key={v} aria-pressed={ans[q.id] === v} onClick={() => setAns({ ...ans, [q.id]: v })} className={`min-h-11 flex-1 rounded-full border font-semibold ${ans[q.id] === v ? "border-clay bg-clay text-white" : "border-line bg-white"}`}>{v === "yes" ? L("हाँ", "Yes") : L("नहीं", "No")}</button>)}</div>
                ) : <input className={`${input} mt-1`} value={ans[q.id] ?? ""} onChange={(e) => setAns({ ...ans, [q.id]: e.target.value })} maxLength={300} required={q.required} />}
              </div>
            ))}
          </section>
        )}

        <section className={`${card} space-y-2`}>
          {label(L("आप क्या चाहते हैं?", "What would you like?"))}
          <div className="grid grid-cols-2 gap-2">{([["refund", L("पैसे वापस", "Refund")], ["replacement", L("बदलकर नया", "Replacement")], ["reshipment", L("दोबारा भेजना", "Re-ship")], ["other", L("कुछ और", "Something else")]] as const).map(([v, t]) => <button type="button" key={v} aria-pressed={want === v} onClick={() => setWant(v)} className={`min-h-11 rounded-full border font-semibold ${want === v ? "border-clay bg-clay text-white" : "border-line bg-white"}`}>{t}</button>)}</div>
          <p className="text-xs text-muted">{L("यह आपकी माँग है; अंतिम निर्णय दोनों पक्षों के सबूत देखकर होता है।", "This is your request. The final decision is made after looking at both sides' evidence.")}</p>
        </section>

        <section className={`${card} space-y-2`}>
          <h2 className="font-bold">{L("सबूत जोड़िए (ज़रूरी नहीं, पर मदद करता है)", "Add evidence (optional, but it helps)")}</h2>
          <p className="text-xs text-muted">{L("JPG, PNG, WebP या PDF, हर फ़ाइल 5 MB तक। सबूत निजी रहते हैं: सिर्फ़ आप, हमारी टीम और (भुगतान रसीद छोड़कर) संबंधित कारीगर देख सकते हैं।", "JPG, PNG, WebP or PDF, up to 5 MB each. Evidence stays private: only you, our team and (except payment receipts) the artisan concerned can see it.")}</p>
          <div className="flex flex-wrap gap-2">
            {def.evidence.map((k) => (
              <label key={k} className={`${btnGhost} cursor-pointer`}>
                + {L(EVIDENCE_LABELS[k].hi, EVIDENCE_LABELS[k].en)}
                <input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp,application/pdf" multiple onChange={(e) => { addFiles(e.target.files, k); e.target.value = ""; }} />
              </label>
            ))}
          </div>
          {fileErr && <Alert>{fileErr}</Alert>}
          {files.length > 0 && <ul className="space-y-1 text-sm">{files.map((p, i) => <li key={i} className="flex items-center justify-between gap-2 rounded-lg bg-cream px-3 py-2"><span className="min-w-0 truncate">{L(EVIDENCE_LABELS[p.kind].hi, EVIDENCE_LABELS[p.kind].en)}: {p.file.name} ({Math.round(p.file.size / 1024)} KB)</span><button type="button" className="font-semibold text-bad" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={L("हटाइए", "Remove")}>✕</button></li>)}</ul>}
        </section>

        {err && <Alert>{err}</Alert>}
        <button className={`${btnPrimary} w-full py-3 text-base`} disabled={busy}>{busy ? L("भेजा जा रहा है…", "Submitting…") : L("शिकायत भेजिए", "Submit complaint")}</button>
        <p className="text-center text-xs text-muted">{L("हम न मानते हैं कि हर ख़रीदार सही है, न यह कि हर कारीगर दोषी है। दोनों पक्षों को सुना जाता है।", "We do not assume every buyer is right, or every artisan at fault. Both sides are heard.")}</p>
      </>}
    </form>
  );
}
