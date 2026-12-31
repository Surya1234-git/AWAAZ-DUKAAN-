"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useLang } from "@/components/LangProvider";
import { getArtisan, getBuyer, saveBuyer, type BuyerProfile } from "@/lib/commerce/client";
import { STATUS_LABEL, PAYMENT_LABEL, COMPLAINT_STATUS_LABEL } from "@/lib/commerce/labels";
import type { ComplaintStatus, OrderPaymentStatus, OrderStatus } from "@/lib/commerce/types";

/** Pick Hindi or English text from the existing language toggle. */
export function useL() {
  const { lang } = useLang();
  return <T,>(hi: T, en: T): T => (lang === "hi" ? hi : en);
}
export const useLabel = () => {
  const { lang } = useLang();
  return (x: { en: string; hi: string }) => (lang === "hi" ? x.hi : x.en);
};

export const btn = "inline-flex min-h-11 items-center justify-center rounded-full px-5 text-sm font-semibold disabled:opacity-50";
export const btnPrimary = `${btn} bg-clay text-white hover:bg-clay-dark`;
export const btnDark = `${btn} bg-indigo-deep text-white`;
export const btnGhost = `${btn} border border-line bg-white text-ink hover:bg-sand`;
export const input = "w-full rounded-xl border border-line bg-white px-4 py-3 text-base";
export const card = "rounded-2xl border border-line bg-white p-4";

const TONE: Record<string, string> = { ok: "bg-leaf-soft text-leaf", warn: "bg-warn-soft text-warn", bad: "bg-bad-soft text-bad", info: "bg-sand text-ink", neutral: "bg-sand text-muted" };
export const Pill = ({ tone = "neutral", children }: { tone?: keyof typeof TONE; children: React.ReactNode }) => (
  <span className={`inline-block whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold ${TONE[tone]}`}>{children}</span>
);
export function OrderPill({ status }: { status: OrderStatus }) {
  const lb = useLabel();
  const s = STATUS_LABEL[status];
  return <Pill tone={s.tone}>{lb(s)}</Pill>;
}
export function PayPill({ status }: { status: OrderPaymentStatus }) {
  const lb = useLabel();
  const s = PAYMENT_LABEL[status] ?? PAYMENT_LABEL.unpaid;
  return <Pill tone={s.tone}>{lb(s)}</Pill>;
}
export function ComplaintPill({ status }: { status: ComplaintStatus }) {
  const lb = useLabel();
  const s = COMPLAINT_STATUS_LABEL[status];
  return <Pill tone={s.tone}>{lb(s)}</Pill>;
}

export const Skeleton = ({ rows = 3 }: { rows?: number }) => (
  <div className="space-y-3" role="status" aria-label="Loading">
    {Array.from({ length: rows }).map((_, i) => (
      <div key={i} className="h-24 animate-pulse rounded-2xl bg-sand" />
    ))}
  </div>
);

export function Empty({ icon = "📦", title, body, action }: { icon?: string; title: string; body?: string; action?: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-line bg-white p-8 text-center">
      <div className="text-4xl" aria-hidden>{icon}</div>
      <h2 className="mt-2 text-lg font-bold">{title}</h2>
      {body && <p className="mt-1 text-sm text-muted">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export const Alert = ({ tone = "bad", children }: { tone?: "bad" | "warn" | "ok" | "info"; children: React.ReactNode }) => (
  <p role={tone === "bad" ? "alert" : "status"} className={`rounded-xl px-4 py-3 text-sm ${TONE[tone]}`}>{children}</p>
);

export const day = (iso?: string, withTime = false): string => {
  if (!iso) return "-";
  const d = new Date(iso);
  return d.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}), timeZone: "Asia/Kolkata" });
};

/** Asks for a name and mobile once, creates the buyer profile, then shows the page. No password: the token stays on this device. */
export function BuyerGate({ children, why }: { children: (b: BuyerProfile) => React.ReactNode; why?: string }) {
  const L = useL();
  const [b, setB] = useState<BuyerProfile | null | undefined>(undefined);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => setB(getBuyer()), []);
  if (b === undefined) return <Skeleton rows={2} />;
  if (b) return <>{children(b)}</>;
  async function go(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    const raw = await fetch("/api/buyers", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, phone }) }).catch(() => null);
    const j = await raw?.json().catch(() => ({}));
    if (!raw?.ok || !j?.buyer) {
      setErr(j?.error === "invalid_phone" ? L("10 अंकों का सही मोबाइल नंबर डालिए", "Enter a valid 10-digit mobile number") : j?.error === "invalid_name" ? L("अपना नाम डालिए", "Enter your name") : j?.error === "rate_limited" ? L("कुछ देर बाद कोशिश कीजिए", "Please try again in a while") : L("कुछ गड़बड़ हुई, फिर कोशिश कीजिए", "Something went wrong, please try again"));
      setBusy(false);
      return;
    }
    const p = { id: j.buyer.id, token: j.token, name: j.buyer.name, phone: j.buyer.phone };
    saveBuyer(p);
    setB(p);
  }
  return (
    <form onSubmit={go} className={`${card} space-y-3`}>
      <h2 className="text-lg font-bold">{L("ख़रीदार प्रोफ़ाइल बनाइए", "Set up your buyer profile")}</h2>
      <p className="text-sm text-muted">{why ?? L("ऑर्डर और शिकायतें इसी फ़ोन पर आपके नाम से सुरक्षित रहती हैं। पासवर्ड नहीं चाहिए।", "Your orders and complaints are kept safe under your name on this phone. No password needed.")}</p>
      <input aria-label={L("नाम", "Name")} className={input} placeholder={L("आपका नाम", "Your name")} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />
      <input aria-label={L("मोबाइल", "Mobile")} className={input} placeholder={L("मोबाइल नंबर", "Mobile number")} inputMode="numeric" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" required />
      {err && <Alert>{err}</Alert>}
      <button className={`${btnPrimary} w-full`} disabled={busy}>{busy ? "…" : L("आगे बढ़िए", "Continue")}</button>
      <p className="text-xs text-muted">{L("यह प्रोफ़ाइल इसी ब्राउज़र में रहती है। फ़ोन बदलने पर पुराने ऑर्डर यहाँ नहीं दिखेंगे; मदद के लिए सपोर्ट से संपर्क कीजिए।", "This profile lives in this browser. On a new phone your old orders will not show; contact support for help.")}</p>
    </form>
  );
}

export const Money = ({ paise, className }: { paise: number; className?: string }) => (
  <span className={className}>₹{(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}</span>
);

export function Back({ href, label }: { href: string; label: string }) {
  return <Link href={href} className="inline-block text-sm font-semibold text-indigo-deep underline">← {label}</Link>;
}

/** A vertical timeline. Used for order progress, tracking events and complaint updates. */
export function Timeline({ items }: { items: { title: string; sub?: string; at?: string; state?: "done" | "now" | "todo" | "bad"; note?: string }[] }) {
  return (
    <ol className="relative space-y-4 border-l-2 border-line pl-5">
      {items.map((it, i) => {
        const c = it.state === "done" ? "bg-leaf border-leaf" : it.state === "now" ? "bg-clay border-clay" : it.state === "bad" ? "bg-bad border-bad" : "bg-white border-line";
        return (
          <li key={i} className="relative">
            <span className={`absolute -left-[1.72rem] top-1 h-3.5 w-3.5 rounded-full border-2 ${c}`} aria-hidden />
            <div className={`font-semibold leading-snug ${it.state === "todo" ? "text-muted" : ""}`}>{it.title}</div>
            {it.sub && <div className="text-sm text-muted">{it.sub}</div>}
            {it.at && <div className="text-xs text-muted">{day(it.at, true)}</div>}
            {it.note && <div className="text-xs italic text-muted">{it.note}</div>}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * The product photo as it was when the order was placed. It needs the buyer's/artisan's credentials, which an <img> tag cannot send,
 * so we fetch it and show it from memory. Falls back to the public photo if the snapshot is missing.
 */
export function OrderImage({ orderId, productId, who = "buyer", className = "h-20 w-20 shrink-0 rounded-xl object-cover" }: { orderId: string; productId: string; who?: "buyer" | "artisan"; className?: string }) {
  const [src, setSrc] = useState<string>(`/api/image/${productId}?w=240`);
  useEffect(() => {
    let url = "";
    let live = true;
    (async () => {
      const h = who === "buyer" ? getBuyerHeaders() : getArtisanHeaders();
      if (!h) return;
      const r = await fetch(`/api/orders/${orderId}/image`, { headers: h }).catch(() => null);
      if (!live || !r?.ok) return;
      url = URL.createObjectURL(await r.blob());
      setSrc(url);
    })();
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [orderId, who]);
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" className={className} onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = "hidden"; }} />;
}
const getBuyerHeaders = () => { const b = getBuyer(); return b ? { "x-buyer-id": b.id, "x-buyer-token": b.token } : null; };
const getArtisanHeaders = () => { const a = getArtisan(); return a ? { "x-artisan-id": a.id, "x-artisan-token": a.token } : null; };
