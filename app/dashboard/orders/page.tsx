"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import ArtisanGate from "@/components/commerce/ArtisanGate";
import { Alert, Back, ComplaintPill, Empty, Money, OrderImage, OrderPill, PayPill, Pill, Skeleton, btnGhost, card, day, useL } from "@/components/commerce/kit";
import { api } from "@/lib/commerce/client";
import type { ComplaintStatus, OrderPaymentStatus, OrderStatus } from "@/lib/commerce/types";

type Row = { id: string; status: OrderStatus; paymentStatus: OrderPaymentStatus; createdAt: string; title_hi: string; title_en: string; quantity: number; totalPaise: number; dispatchBy?: string; acceptBy: string; delayed: boolean; productId: string; hasImage: boolean; buyerName: string; needsPaymentConfirm: boolean; complaints: number };
type Data = {
  orders: Row[];
  summary: { total: number; new: number; awaitingAcceptance: number; preparing: number; shipped: number; delivered: number; cancelled: number; pendingComplaints: number; delayed: number };
  complaints: { id: string; orderId?: string; category: string; status: ComplaintStatus; summary: string; createdAt: string; artisanDueBy?: string }[];
};
const FILTERS = ["all", "new", "accepted", "preparing", "ready", "shipped", "delivered", "cancelled", "complaints"] as const;
type F = (typeof FILTERS)[number];
const match: Record<Exclude<F, "all" | "complaints">, OrderStatus[]> = {
  new: ["pending_payment", "payment_confirmed", "awaiting_acceptance"], accepted: ["accepted"], preparing: ["preparing"], ready: ["ready_for_pickup", "pickup_scheduled"],
  shipped: ["shipped", "in_transit", "out_for_delivery", "delivery_failed"], delivered: ["delivered", "completed", "dispute_opened", "dispute_resolved"],
  cancelled: ["cancelled", "rejected", "refund_initiated", "refund_processing", "refunded", "cancellation_requested"],
};

export default function ArtisanOrders() {
  const L = useL();
  return (
    <div className="space-y-4">
      <Back href="/dashboard" label={L("मेरी दुकान", "My shop")} />
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold">{L("ऑर्डर", "Orders")}</h1>
        <div className="flex gap-2"><Link href="/dashboard/earnings" className={btnGhost}>{L("कमाई", "Earnings")}</Link><Link href="/dashboard/order-settings" className={btnGhost}>{L("ऑर्डर सेटिंग", "Order settings")}</Link></div></div>
      <ArtisanGate>{() => <List />}</ArtisanGate>
    </div>
  );
}

function List() {
  const L = useL();
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState(false);
  const [f, setF] = useState<F>("all");
  const load = useCallback(async () => {
    const r = await api<Data>("/api/artisan/orders", { who: "artisan" });
    if (r.ok) setD(r.data); else setErr(true);
  }, []);
  useEffect(() => { load(); }, [load]);
  const rows = useMemo(() => (d ? d.orders.filter((o) => f === "all" || (f !== "complaints" && match[f].includes(o.status)) || (f === "complaints" && o.complaints > 0)) : []), [d, f]);
  if (err) return <Alert>{L("लोड नहीं हो सका।", "Could not load.")} <button className="underline" onClick={load}>{L("फिर कोशिश", "Retry")}</button></Alert>;
  if (!d) return <Skeleton rows={4} />;
  const s = d.summary;
  const tiles: [string, number, boolean][] = [[L("कुल ऑर्डर", "Total orders"), s.total, false], [L("नए", "New"), s.new, s.new > 0], [L("स्वीकृति बाक़ी", "Awaiting acceptance"), s.awaitingAcceptance, s.awaitingAcceptance > 0], [L("तैयार हो रहे", "Being prepared"), s.preparing, false], [L("भेजे गए", "Shipped"), s.shipped, false], [L("पहुँच गए", "Delivered"), s.delivered, false], [L("रद्द", "Cancelled"), s.cancelled, false], [L("खुली शिकायतें", "Pending complaints"), s.pendingComplaints, s.pendingComplaints > 0]];
  const names: Record<F, string> = { all: L("सभी", "All"), new: L("नए", "New"), accepted: L("स्वीकार", "Accepted"), preparing: L("तैयारी", "Preparing"), ready: L("पिकअप के लिए", "Ready for pickup"), shipped: L("भेजे", "Shipped"), delivered: L("पहुँचे", "Delivered"), cancelled: L("रद्द", "Cancelled"), complaints: L("शिकायतें", "Complaints") };
  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{tiles.map(([l, n, hot]) => <div key={l} className={`${card} !p-3 text-center ${hot ? "border-clay" : ""}`}><div className={`text-2xl font-bold ${hot ? "text-clay" : ""}`}>{n}</div><div className="text-xs text-muted">{l}</div></div>)}</div>
      {s.delayed > 0 && <Alert tone="warn">{L(`${s.delayed} ऑर्डर भेजने की तारीख़ से आगे हैं। जल्दी भेजिए या ख़रीदार को बताइए।`, `${s.delayed} order(s) are past their dispatch date. Please dispatch them or tell the buyer.`)}</Alert>}
      <div className="-mx-4 overflow-x-auto px-4"><div role="group" aria-label={L("फ़िल्टर", "Filter")} className="flex w-max gap-2">{FILTERS.map((x) => <button key={x} aria-pressed={f === x} onClick={() => setF(x)} className={`min-h-10 whitespace-nowrap rounded-full border px-4 text-sm font-semibold ${f === x ? "border-indigo-deep bg-indigo-deep text-white" : "border-line bg-white"}`}>{names[x]}</button>)}</div></div>
      {f === "complaints" && d.complaints.length > 0 && <ul className="space-y-2">{d.complaints.map((c) => <li key={c.id}><Link href={`/complaints/${c.id}`} className={`${card} flex items-center justify-between gap-2 !p-3`}><span className="min-w-0"><b>{c.id}</b><span className="block truncate text-sm text-muted">{c.summary}{c.artisanDueBy && c.status === "waiting_artisan" ? ` · ${L("जवाब की अंतिम तारीख़", "reply by")} ${day(c.artisanDueBy)}` : ""}</span></span><ComplaintPill status={c.status} /></Link></li>)}</ul>}
      {rows.length === 0 ? <Empty icon="🧵" title={d.orders.length ? L("इस फ़िल्टर में कोई ऑर्डर नहीं", "No orders in this filter") : L("अभी कोई ऑर्डर नहीं", "No orders yet")} body={d.orders.length ? undefined : L("जब कोई ख़रीदार आपका सामान ख़रीदेगा, ऑर्डर यहाँ दिखेगा।", "When a buyer orders your product, it will show up here.")} /> : (
        <ul className="space-y-3">{rows.map((o) => (
          <li key={o.id}><Link href={`/dashboard/orders/${o.id}`} className={`${card} block space-y-2 hover:bg-cream ${o.status === "awaiting_acceptance" || o.needsPaymentConfirm ? "border-clay" : ""}`}>
            <div className="flex gap-3">
              {o.hasImage ? <OrderImage orderId={o.id} productId={o.productId} who="artisan" /> : <div className="h-20 w-20 shrink-0 rounded-xl bg-sand" />}
              <div className="min-w-0 flex-1"><div className="font-semibold leading-snug">{L(o.title_hi, o.title_en)} × {o.quantity}</div><div className="truncate text-xs text-muted">{o.id} · {o.buyerName} · {day(o.createdAt)}</div><div className="font-bold text-clay"><Money paise={o.totalPaise} /></div></div>
            </div>
            <div className="flex flex-wrap gap-2"><OrderPill status={o.status} /><PayPill status={o.paymentStatus} />{o.delayed && <Pill tone="warn">{L("देरी", "Delayed")}</Pill>}{o.complaints > 0 && <Pill tone="bad">{L("शिकायत", "Complaint")}</Pill>}</div>
            <p className="text-xs text-muted">
              {o.needsPaymentConfirm ? L("⚡ ख़रीदार ने भुगतान किया बताया है। UPI ऐप देखकर पुष्टि कीजिए", "⚡ Buyer says they paid. Check your UPI app and confirm") : o.status === "awaiting_acceptance" ? L(`⚡ ${day(o.acceptBy, true)} तक स्वीकार/अस्वीकार कीजिए`, `⚡ Accept or reject by ${day(o.acceptBy, true)}`) : o.dispatchBy ? L(`भेजने की तारीख़: ${day(o.dispatchBy)}`, `Dispatch by: ${day(o.dispatchBy)}`) : ""}
            </p>
          </Link></li>
        ))}</ul>
      )}
    </>
  );
}
