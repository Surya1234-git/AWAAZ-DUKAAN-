"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import GovHelp from "@/components/commerce/GovHelp";
import { Alert, Back, ComplaintPill, Money, Pill, Skeleton, btnDark, btnGhost, btnPrimary, card, day, input, useL, useLabel } from "@/components/commerce/kit";
import { api, getArtisan, getBuyer } from "@/lib/commerce/client";
import { EVIDENCE_LABELS } from "@/lib/commerce/complaintConfig";
import type { Advice } from "@/lib/commerce/escalation";
import type { Complaint, ComplaintMessage, EvidenceKind, Resolution } from "@/lib/commerce/types";

type View = {
  role: "buyer" | "artisan";
  complaint: Complaint;
  messages: ComplaintMessage[];
  evidence: { id: string; kind: EvidenceKind; fileName: string; mime: string; size: number; sha256: string; uploadedByRole: string; createdAt: string; scan: string }[];
  resolutions: Resolution[];
  order: { id: string; status: string; title: string; totalPaise: number; dispatchBy?: string; delayed: boolean } | null;
  shipment: { courierName: string; awb: string; mode: string; status: string; trackingUrl?: string } | null;
  category: { en: string; hi: string; questions: { id: string; en: string; hi: string }[] };
  advice?: Advice;
};
type Section = { title: string; source: "platform" | "buyer" | "seller" | "review" | "info"; note?: string; items: { label: string; value: string }[] };

const SELLER_KINDS: EvidenceKind[] = ["dispatch_proof", "package_photo", "courier_screenshot", "communication", "product_photo", "other"];

export default function ComplaintPage() {
  const L = useL();
  const { id } = useParams<{ id: string }>();
  const [v, setV] = useState<View | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    if (!getBuyer() && !getArtisan()) return setErr("signin");
    const r = await api<View>(`/api/complaints/${id}`, { who: "auto" });
    if (r.ok) { setV(r.data); setErr(""); } else setErr(r.status === 404 ? "nf" : r.status === 401 ? "signin" : "load");
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const back = v?.role === "artisan" ? "/dashboard/orders" : "/buyer-protection#mine";
  return (
    <div className="space-y-4">
      <Back href={back} label={v?.role === "artisan" ? L("मेरे ऑर्डर", "My orders") : L("ख़रीदार सुरक्षा केंद्र", "Buyer Protection Centre")} />
      {err === "signin" && <Alert tone="warn">{L("यह शिकायत देखने के लिए उसी फ़ोन पर आइए जिससे आपने दर्ज की थी, या कारीगर के रूप में साइन इन कीजिए।", "Open this on the phone you used to file it, or sign in as the artisan it concerns.")} <Link href="/dashboard" className="underline">{L("मेरी दुकान", "My shop")}</Link></Alert>}
      {err === "nf" && <Alert>{L("यह शिकायत नहीं मिली, या आपके पास इसे देखने की अनुमति नहीं है।", "Complaint not found, or you do not have access to it.")}</Alert>}
      {err === "load" && <Alert>{L("लोड नहीं हो सका।", "Could not load.")} <button className="underline" onClick={load}>{L("फिर कोशिश", "Retry")}</button></Alert>}
      {!v && !err && <Skeleton rows={4} />}
      {v && <Body v={v} reload={load} />}
    </div>
  );
}

function Body({ v, reload }: { v: View; reload: () => void }) {
  const L = useL();
  const lb = useLabel();
  const c = v.complaint;
  const buyer = v.role === "buyer";
  const open = !["resolved", "rejected", "closed"].includes(c.status);
  const [msg, setMsg] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState("");
  const [kind, setKind] = useState<EvidenceKind>(buyer ? "product_photo" : "dispatch_proof");
  const [note, setNote] = useState("");
  const [reopen, setReopen] = useState("");
  const proposed = v.resolutions.find((r) => r.status === "proposed");
  const decided = v.resolutions.filter((r) => r.status === "final" || r.status === "accepted");
  const who = v.role;

  async function send() {
    if (msg.trim().length < 2) return;
    setBusy("msg");
    const r = await api(`/api/complaints/${c.id}/message`, { body: { body: msg }, who });
    setBusy("");
    if (r.ok) { setMsg(""); reload(); } else setInfo(r.data.message ?? r.data.error ?? "error");
  }
  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy("up"); setInfo("");
    for (const f of Array.from(files)) {
      if (f.size > 5 * 1024 * 1024) { setInfo(L(`${f.name}: 5 MB से बड़ी`, `${f.name}: larger than 5 MB`)); continue; }
      const fd = new FormData(); fd.append("file", f); fd.append("kind", kind);
      const r = await api(`/api/complaints/${c.id}/evidence`, { form: fd, who });
      if (!r.ok) setInfo(`${f.name}: ${r.data.message ?? r.data.error}`);
    }
    setBusy(""); reload();
  }
  async function openFile(eid: string, name: string) {
    const h: Record<string, string> = {};
    const b = who === "buyer" ? getBuyer() : null, a = who === "artisan" ? getArtisan() : null;
    if (b) { h["x-buyer-id"] = b.id; h["x-buyer-token"] = b.token; }
    if (a) { h["x-artisan-id"] = a.id; h["x-artisan-token"] = a.token; }
    const r = await fetch(`/api/complaints/${c.id}/evidence/${eid}`, { headers: h });
    if (!r.ok) return setInfo(L("फ़ाइल नहीं खुली", "Could not open the file"));
    const url = URL.createObjectURL(await r.blob());
    const w = window.open(url, "_blank", "noopener");
    if (!w) { const el = document.createElement("a"); el.href = url; el.download = name; el.click(); }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  async function respond(accept: boolean) {
    setBusy("resp");
    const r = await api(`/api/complaints/${c.id}/respond`, { body: { accept, note }, who: "buyer" });
    setBusy("");
    if (r.ok) reload(); else setInfo(r.data.message ?? r.data.error ?? "error");
  }
  async function doReopen() {
    setBusy("reopen");
    const r = await api(`/api/complaints/${c.id}/reopen`, { body: { reason: reopen }, who: "buyer" });
    setBusy("");
    if (r.ok) { setReopen(""); reload(); } else setInfo(r.data.message ?? r.data.error ?? "error");
  }

  const timeline = v.messages.filter((m) => m.kind !== "system");
  return (
    <div className="space-y-4">
      <header className={`${card} space-y-2`}>
        <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-xl font-bold">{c.id}</h1><ComplaintPill status={c.status} /></div>
        <p className="font-semibold">{c.summary}</p>
        <p className="text-sm text-muted">{lb(v.category)} · {day(c.createdAt)}{c.amountPaise > 0 && <> · <Money paise={c.amountPaise} /></>}</p>
        {v.order && <p className="text-sm">{L("ऑर्डर", "Order")}: <Link className="font-semibold underline" href={buyer ? `/my-orders/${v.order.id}` : `/dashboard/orders/${v.order.id}`}>{v.order.id}</Link> · {v.order.title}</p>}
      </header>

      {!buyer && c.status === "waiting_artisan" && <Alert tone="warn">{L(`आपके जवाब की अंतिम तारीख़: ${day(c.artisanDueBy)}। अपनी बात लिखिए और सबूत (भेजने की रसीद, पैकिंग की फ़ोटो) जोड़िए।`, `Please respond by ${day(c.artisanDueBy)}. Tell your side and add proof (dispatch receipt, packing photos).`)}</Alert>}
      {buyer && c.status === "waiting_buyer" && <Alert tone="warn">{L("हमें आपसे और जानकारी चाहिए। नीचे संदेश या सबूत जोड़िए।", "We need more from you. Add a message or evidence below.")}</Alert>}
      {buyer && c.status === "waiting_artisan" && <Alert tone="info">{L(`कारीगर को ${day(c.artisanDueBy)} तक जवाब देना है। जवाब न आए तो मामला हमारी टीम के पास जाता है।`, `The artisan has until ${day(c.artisanDueBy)} to respond. If they do not, it goes to our review team.`)}</Alert>}

      {proposed && (
        <section className={`${card} space-y-2 border-clay`}>
          <h2 className="text-lg font-bold">{L("प्रस्तावित समाधान", "Proposed resolution")}</h2>
          <p><Pill tone="warn">{proposed.type.replace(/_/g, " ")}</Pill>{proposed.refundAmountPaise ? <> <Money paise={proposed.refundAmountPaise} className="font-bold" /></> : null}</p>
          <p className="text-sm">{proposed.explanation}</p>
          {buyer ? <>
            <input className={input} placeholder={L("मना करते हैं तो कारण (ज़रूरी नहीं)", "If you decline, why (optional)")} value={note} onChange={(e) => setNote(e.target.value)} maxLength={400} />
            <div className="flex gap-2"><button className={`${btnPrimary} flex-1`} disabled={!!busy} onClick={() => respond(true)}>{L("स्वीकार", "Accept")}</button><button className={`${btnGhost} flex-1`} disabled={!!busy} onClick={() => respond(false)}>{L("स्वीकार नहीं", "Decline")}</button></div>
          </> : <p className="text-xs text-muted">{L("ख़रीदार के जवाब का इंतज़ार है।", "Waiting for the buyer's reply.")}</p>}
        </section>
      )}
      {decided.map((r) => (
        <section key={r.id} className={`${card} space-y-1`}>
          <h2 className="text-lg font-bold">{L("निर्णय", "Decision")}</h2>
          <p><Pill tone={r.type === "rejected" || r.type === "delivery_confirmed" ? "neutral" : "ok"}>{r.type.replace(/_/g, " ")}</Pill>{r.refundAmountPaise ? <> <Money paise={r.refundAmountPaise} className="font-bold" /></> : null}</p>
          <p className="text-sm">{r.explanation}</p>
          <p className="text-xs text-muted">{day(r.decidedAt, true)}</p>
          {buyer && r.type === "refund" && v.order && <Link href={`/refunds/${v.order.id}`} className="text-sm font-semibold text-indigo-deep underline">{L("वापसी की स्थिति", "Refund status")}</Link>}
        </section>
      ))}

      <section className={`${card} space-y-2 text-sm`}>
        <h2 className="text-lg font-bold">{L("शिकायत का ब्योरा", "Complaint details")}</h2>
        <p className="whitespace-pre-wrap">{c.details}</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="text-muted">{L("घटना की तारीख़", "Date")}</dt><dd>{c.incidentDate}</dd>
          <dt className="text-muted">{L("चाहते हैं", "Requested")}</dt><dd>{c.desiredResolution}</dd>
          {Object.entries(c.answers).map(([k, val]) => <div key={k} className="contents"><dt className="text-muted">{v.category.questions.find((q) => q.id === k)?.en ?? k}</dt><dd>{val}</dd></div>)}
        </dl>
      </section>

      <section className={`${card} space-y-2 text-sm`}>
        <h2 className="text-lg font-bold">{L("स्वचालित जाँच (प्लेटफ़ॉर्म रिकॉर्ड)", "Automatic check (platform records)")}</h2>
        <ul className="list-disc space-y-1 pl-5">{c.autoReview.findings.map((f) => <li key={f.code}>{f.en}</li>)}</ul>
        {v.shipment && <p className="text-xs text-muted">{v.shipment.courierName} · {v.shipment.awb} · {v.shipment.mode === "api" ? L("कूरियर-सत्यापित", "courier-verified") : L("कारीगर द्वारा दी गई", "seller-reported")}{v.shipment.trackingUrl && <> · <a className="underline" href={v.shipment.trackingUrl} target="_blank" rel="noopener noreferrer">{L("ट्रैकिंग", "tracking")}</a></>}</p>}
      </section>

      <section className={`${card} space-y-2`}>
        <h2 className="text-lg font-bold">{L("सबूत", "Evidence")}</h2>
        {v.evidence.length === 0 ? <p className="text-sm text-muted">{L("अभी कोई फ़ाइल नहीं।", "No files yet.")}</p> : (
          <ul className="space-y-1 text-sm">{v.evidence.map((e) => <li key={e.id} className="flex items-center justify-between gap-2 rounded-lg bg-cream px-3 py-2"><span className="min-w-0 truncate">{lb(EVIDENCE_LABELS[e.kind])} · {e.uploadedByRole} · {e.fileName}</span><button className="shrink-0 font-semibold text-indigo-deep underline" onClick={() => openFile(e.id, e.fileName)}>{L("खोलिए", "Open")}</button></li>)}</ul>
        )}
        {open && (
          <div className="space-y-2 rounded-xl border border-dashed border-line p-3">
            <select className={input} value={kind} onChange={(e) => setKind(e.target.value as EvidenceKind)} aria-label={L("सबूत का प्रकार", "Evidence type")}>
              {(Object.keys(EVIDENCE_LABELS) as EvidenceKind[]).filter((k) => buyer || SELLER_KINDS.includes(k)).map((k) => <option key={k} value={k}>{lb(EVIDENCE_LABELS[k])}</option>)}
            </select>
            <label className={`${btnGhost} w-full cursor-pointer`}>{busy === "up" ? "…" : L("+ फ़ाइल चुनिए (JPG/PNG/WebP/PDF, 5 MB तक)", "+ Choose files (JPG/PNG/WebP/PDF, up to 5 MB)")}<input type="file" multiple className="sr-only" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => { upload(e.target.files); e.target.value = ""; }} /></label>
            <p className="text-xs text-muted">{L("सबूत निजी हैं। फ़ोटो से लोकेशन जैसी छिपी जानकारी हटा दी जाती है।", "Evidence is private. Hidden data such as GPS location is removed from photos.")}</p>
          </div>
        )}
      </section>

      <section className={`${card} space-y-3`}>
        <h2 className="text-lg font-bold">{L("बातचीत और अपडेट", "Conversation and updates")}</h2>
        <ol className="space-y-2">
          {timeline.map((m) => (
            <li key={m.id} className={`rounded-xl p-3 text-sm ${m.kind === "status" ? "bg-sand text-muted" : m.authorRole === who ? "bg-cream" : "border border-line"}`}>
              <div className="text-xs font-semibold text-muted">{m.kind === "status" ? L("स्थिति", "Status") : m.authorRole === "admin" ? "Awaaz Dukaan" : m.authorRole === who ? L("आप", "You") : m.authorRole === "buyer" ? L("ख़रीदार", "Buyer") : L("कारीगर", "Artisan")} · {day(m.createdAt, true)}</div>
              <div className="whitespace-pre-wrap">{m.body}</div>
            </li>
          ))}
        </ol>
        {c.status !== "closed" && (
          <div className="space-y-2">
            <textarea className={`${input} min-h-24`} value={msg} onChange={(e) => setMsg(e.target.value)} maxLength={2000} placeholder={buyer ? L("संदेश लिखिए", "Write a message") : L("अपना जवाब लिखिए", "Write your reply")} aria-label={L("संदेश", "Message")} />
            <button className={`${btnDark} w-full`} disabled={busy === "msg" || msg.trim().length < 2} onClick={send}>{buyer ? L("भेजिए", "Send") : L("जवाब भेजिए", "Send reply")}</button>
          </div>
        )}
        {info && <Alert tone="warn">{info}</Alert>}
      </section>

      {buyer && ["resolved", "rejected", "closed"].includes(c.status) && (
        <section className={`${card} space-y-2`}>
          <h2 className="text-lg font-bold">{L("निर्णय से सहमत नहीं?", "Disagree with the outcome?")}</h2>
          <p className="text-sm text-muted">{L("तय समय के भीतर आप कारण या नई जानकारी के साथ शिकायत फिर खुलवा सकते हैं।", "Within the appeal period you can reopen the complaint with your reason or new information.")}</p>
          <textarea className={`${input} min-h-20`} value={reopen} onChange={(e) => setReopen(e.target.value)} maxLength={800} placeholder={L("क्या नया है या आप क्यों असहमत हैं?", "What is new, or why do you disagree?")} />
          <button className={`${btnGhost} w-full`} disabled={reopen.trim().length < 10 || !!busy} onClick={doReopen}>{L("शिकायत फिर खोलिए", "Reopen complaint")}</button>
        </section>
      )}

      {buyer && v.advice && <Escalation advice={v.advice} complaintId={c.id} />}
    </div>
  );
}

function Escalation({ advice, complaintId }: { advice: Advice; complaintId: string }) {
  const L = useL();
  const lb = useLabel();
  const [showReport, setShowReport] = useState(false);
  return (
    <section className="space-y-3" aria-labelledby="esc">
      <div className={`${card} space-y-2 ${advice.level === 3 ? "border-bad" : advice.level === 2 ? "border-warn" : ""}`}>
        <h2 id="esc" className="text-lg font-bold">{L("अगला क़दम क्या हो?", "What to do next")}</h2>
        <p className="font-semibold">{lb(advice.headline)}</p>
        <ul className="list-disc space-y-1 pl-5 text-sm">{advice.steps.map((s, i) => <li key={i}>{lb(s)}</li>)}</ul>
        <p className="text-xs text-muted">{advice.caveat.en}</p>
        {!showReport && <button className={btnGhost} onClick={() => setShowReport(true)}>{L("मेरी शिकायत की रिपोर्ट तैयार कीजिए", "Prepare my complaint report")}</button>}
      </div>
      {showReport && <ReportBuilder complaintId={complaintId} />}
      {advice.level >= 2 && <GovHelp highlight={advice.level} />}
    </section>
  );
}

const SRC: Record<Section["source"], [string, "ok" | "warn" | "info" | "neutral"]> = { platform: ["Verified platform record", "ok"], buyer: ["Your statement", "warn"], seller: ["Artisan's statement", "warn"], review: ["Awaaz Dukaan review", "info"], info: ["Information", "neutral"] };

function ReportBuilder({ complaintId }: { complaintId: string }) {
  const L = useL();
  const [contact, setContact] = useState(false);
  const [data, setData] = useState<{ sections: Section[]; disclaimer: string } | null>(null);
  const [ok, setOk] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setData(null); api<{ sections: Section[]; disclaimer: string }>(`/api/complaints/${complaintId}/report?includeContact=${contact ? 1 : 0}`, { who: "buyer" }).then((r) => (r.ok ? setData(r.data) : setErr(r.data.message ?? r.data.error ?? "error"))); }, [complaintId, contact]);

  async function download() {
    setBusy(true); setErr("");
    const b = getBuyer()!;
    const r = await fetch(`/api/complaints/${complaintId}/report`, { method: "POST", headers: { "content-type": "application/json", "x-buyer-id": b.id, "x-buyer-token": b.token }, body: JSON.stringify({ approved: true, includeContact: contact }) }).catch(() => null);
    setBusy(false);
    if (!r?.ok) return setErr(L("रिपोर्ट नहीं बन सकी", "Could not create the report"));
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement("a"); a.href = url; a.download = `complaint-report-${complaintId}.pdf`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
  return (
    <div className={`${card} space-y-3`}>
      <h3 className="text-lg font-bold">{L("रिपोर्ट की समीक्षा कीजिए", "Review your report")}</h3>
      <p className="text-sm text-muted">{L("डाउनलोड से पहले नीचे जाँच लीजिए कि क्या शामिल है। यह रिपोर्ट कहीं भेजी नहीं जाती: आप इसे ख़ुद आधिकारिक चैनल पर इस्तेमाल करते हैं।", "Check what is included before you download. The report is not sent anywhere: you decide whether to use it with an official channel.")}</p>
      <label className="flex items-start gap-2 text-sm font-semibold"><input type="checkbox" className="mt-0.5 h-5 w-5 accent-clay" checked={contact} onChange={(e) => { setContact(e.target.checked); setOk(false); }} />{L("मेरा नाम, मोबाइल और डिलीवरी पता शामिल करें (मेरी सहमति)", "Include my name, mobile number and delivery address (I consent)")}</label>
      {!data ? <Skeleton rows={2} /> : data.sections.map((s, i) => (
        <details key={i} className="rounded-xl border border-line p-3 text-sm" open={i < 2}>
          <summary className="cursor-pointer font-semibold">{s.title} <Pill tone={SRC[s.source][1]}>{SRC[s.source][0]}</Pill></summary>
          {s.note && <p className="mt-1 text-xs text-muted">{s.note}</p>}
          <dl className="mt-2 space-y-1">{s.items.map((it, j) => <div key={j}><dt className="text-xs font-semibold text-muted">{it.label}</dt><dd className="break-words">{it.value}</dd></div>)}</dl>
        </details>
      ))}
      {data && <p className="rounded-xl bg-sand p-3 text-xs font-semibold">{data.disclaimer}</p>}
      <label className="flex items-start gap-2 text-sm font-semibold"><input type="checkbox" className="mt-0.5 h-5 w-5 accent-clay" checked={ok} onChange={(e) => setOk(e.target.checked)} />{L("मैंने रिपोर्ट देख ली है और डाउनलोड करना चाहता/चाहती हूँ", "I have reviewed this report and want to download it")}</label>
      {err && <Alert>{err}</Alert>}
      <button className={`${btnPrimary} w-full`} disabled={!ok || busy || !data} onClick={download}>{busy ? "…" : L("PDF डाउनलोड कीजिए", "Download PDF")}</button>
    </div>
  );
}
