"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { BuyerGate, Empty, Money, OrderImage, OrderPill, PayPill, Skeleton, btnPrimary, btnGhost, card, day, input, useL } from "@/components/commerce/kit";
import { api } from "@/lib/commerce/client";
import type { OrderPaymentStatus, OrderStatus } from "@/lib/commerce/types";

type Row = { id: string; status: OrderStatus; paymentStatus: OrderPaymentStatus; createdAt: string; title_hi: string; title_en: string; quantity: number; totalPaise: number; artisanId: string; dispatchBy?: string; delayed: boolean; hasImage: boolean; productId: string; expectedDelivery?: string; awb?: string; courierName?: string };
type Data = { orders: Row[]; summary: { total: number; active: number; delivered: number; cancelled: number; refunds: number; openComplaints: number } };
const FILTERS = ["all", "active", "delivered", "cancelled"] as const;

export default function MyOrders() {
  const L = useL();
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{L("मेरे ऑर्डर", "My orders")}</h1>
      <BuyerGate>{() => <List />}</BuyerGate>
    </div>
  );
}

function List() {
  const L = useL();
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const [f, setF] = useState<(typeof FILTERS)[number]>("all");
  const [q, setQ] = useState("");
  const load = useCallback(async () => {
    const r = await api<Data>("/api/orders");
    if (r.ok) setD(r.data);
    else setErr(r.data.error === "auth_required" ? "auth" : "load");
  }, []);
  useEffect(() => { load(); }, [load]);

  const rows = useMemo(() => {
    if (!d) return [];
    const term = q.trim().toLowerCase();
    return d.orders.filter((o) => {
      const done = ["delivered", "completed"].includes(o.status), cancelled = ["cancelled", "rejected", "refunded"].includes(o.status);
      const ok = f === "all" || (f === "active" && !done && !cancelled) || (f === "delivered" && done) || (f === "cancelled" && cancelled);
      return ok && (!term || o.id.toLowerCase().includes(term) || o.title_en.toLowerCase().includes(term) || o.title_hi.includes(term));
    });
  }, [d, f, q]);

  if (err) return <p role="alert" className="text-bad">{err === "auth" ? L("इस फ़ोन पर प्रोफ़ाइल नहीं मिली।", "No buyer profile on this phone.") : L("लोड नहीं हो सका। फिर कोशिश कीजिए।", "Could not load. Please try again.")} <button className="underline" onClick={load}>{L("फिर कोशिश", "Retry")}</button></p>;
  if (!d) return <Skeleton />;
  const s = d.summary;
  const tiles: [string, number, string][] = [[L("कुल", "Total"), s.total, "/my-orders"], [L("चालू", "Active"), s.active, ""], [L("पहुँचे", "Delivered"), s.delivered, ""], [L("रद्द", "Cancelled"), s.cancelled, ""], [L("वापसी", "Refunds"), s.refunds, ""], [L("खुली शिकायतें", "Open complaints"), s.openComplaints, "/buyer-protection#mine"]];
  return (
    <>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {tiles.map(([l, n, href]) => {
          const inner = <><div className="text-2xl font-bold text-clay">{n}</div><div className="text-xs text-muted">{l}</div></>;
          return href && l !== L("कुल", "Total") ? <Link key={l} href={href} className={`${card} !p-3 text-center`}>{inner}</Link> : <div key={l} className={`${card} !p-3 text-center`}>{inner}</div>;
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label={L("फ़िल्टर", "Filter")} className="flex overflow-hidden rounded-full border border-line bg-white text-sm">
          {FILTERS.map((x) => <button key={x} aria-pressed={f === x} onClick={() => setF(x)} className={`min-h-10 px-3 font-medium ${f === x ? "bg-indigo-deep text-white" : ""}`}>{{ all: L("सभी", "All"), active: L("चालू", "Active"), delivered: L("पहुँचे", "Delivered"), cancelled: L("रद्द", "Cancelled") }[x]}</button>)}
        </div>
        <input aria-label={L("खोजिए", "Search")} className={`${input} !w-auto min-w-0 flex-1 !py-2`} placeholder={L("ऑर्डर ID या नाम से खोजिए", "Search by order ID or name")} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {rows.length === 0 ? (
        d.orders.length === 0 ? <Empty icon="🧺" title={L("अभी कोई ऑर्डर नहीं", "No orders yet")} body={L("किसी कारीगर का हाथ का बना सामान चुनिए और ऑर्डर कीजिए।", "Pick something handmade and place your first order.")} action={<Link href="/browse" className={btnPrimary}>{L("खोजिए", "Explore")}</Link>} /> : <Empty icon="🔍" title={L("कोई ऑर्डर नहीं मिला", "No matching orders")} />
      ) : (
        <ul className="space-y-3">
          {rows.map((o) => (
            <li key={o.id} className={`${card} space-y-2`}>
              <div className="flex gap-3">
                {o.hasImage ? <OrderImage orderId={o.id} productId={o.productId} /> : <div className="h-20 w-20 shrink-0 rounded-xl bg-sand" aria-hidden />}
                <div className="min-w-0 flex-1">
                  <div className="font-semibold leading-snug">{L(o.title_hi, o.title_en)} × {o.quantity}</div>
                  <div className="truncate text-xs text-muted">{o.id} · {day(o.createdAt)}</div>
                  <div className="font-bold text-clay"><Money paise={o.totalPaise} /></div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2"><OrderPill status={o.status} /><PayPill status={o.paymentStatus} />{o.delayed && <span className="rounded-full bg-warn-soft px-3 py-1 text-xs font-semibold text-warn">{L("देरी", "Delayed")}</span>}</div>
              {(o.expectedDelivery || o.dispatchBy) && <p className="text-xs text-muted">{o.expectedDelivery ? L(`अनुमानित डिलीवरी: ${day(o.expectedDelivery)}`, `Expected delivery: ${day(o.expectedDelivery)}`) : L(`भेजने की तारीख़: ${day(o.dispatchBy)}`, `Dispatch by: ${day(o.dispatchBy)}`)}</p>}
              <div className="flex gap-2">
                <Link href={`/my-orders/${o.id}#tracking`} className={`${btnGhost} flex-1`}>{L("ट्रैक कीजिए", "Track")}</Link>
                <Link href={`/my-orders/${o.id}`} className={`${btnPrimary} flex-1`}>{L("विवरण", "View details")}</Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
