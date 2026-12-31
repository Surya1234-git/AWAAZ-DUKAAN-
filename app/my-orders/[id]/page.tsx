"use client";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { Alert, Back, BuyerGate, ComplaintPill, Money, OrderImage, OrderPill, PayPill, Pill, Skeleton, Timeline, btnDark, btnGhost, btnPrimary, card, day, input, useL, useLabel } from "@/components/commerce/kit";
import { api } from "@/lib/commerce/client";
import { STATUS_LABEL } from "@/lib/commerce/labels";
import type { Address, ComplaintStatus, OrderHistory, OrderStatus, Refund } from "@/lib/commerce/types";

type Detail = {
  order: { id: string; status: OrderStatus; paymentStatus: never; paymentMethod: string; createdAt: string; items: { productId: string; title_hi: string; title_en: string; quantity: number; unitPricePaise: number; productSignature?: string }[]; amounts: { subtotal: number; shipping: number; tax: number; discount: number; total: number }; dispatchBy?: string; acceptBy: string; delayed: boolean; deliveredAt?: string; deliveryEvidence?: { source: string; at: string }; cancelRequest?: { reason: string }; rejection?: { reason: string }; cancelReason?: string; snapshotImage: boolean };
  history: OrderHistory[];
  payments: { id: string; method: string; status: string; amountPaise: number; paidAt?: string; verification: string; paymentUrl?: string; utr?: string; failureReason?: string }[];
  refunds: Refund[];
  address: Address | null;
  artisan: { id: string; name: string; district: string; craft: string; verified: boolean } | null;
  shipment: { courierName: string; awb: string; mode: "manual" | "api"; status: string; trackingUrl?: string; expectedDelivery?: string } | null;
  tracking: { verified: boolean; source: string | null; events: { id: string; status: string; location?: string; at: string }[] };
  upi: { link: string; upiId: string; payee: string; amountPaise: number } | null;
  canCancel: "immediate" | "request" | null;
  canConfirmReceipt: boolean;
  canComplain: boolean;
  refundableAmountPaise: number;
  complaints: { id: string; category: string; status: ComplaintStatus; summary: string; createdAt: string; open: boolean }[];
  policy: { en: string; hi: string }[];
};

export default function OrderPage() {
  const L = useL();
  return (
    <div className="space-y-4">
      <Back href="/my-orders" label={L("मेरे ऑर्डर", "My orders")} />
      <BuyerGate>{() => <Suspense fallback={<Skeleton />}><Inner /></Suspense>}</BuyerGate>
    </div>
  );
}

const STEPS: { to: OrderStatus[]; hi: string; en: string }[] = [
  { to: ["payment_confirmed", "awaiting_acceptance"], hi: "ऑर्डर और भुगतान पक्का", en: "Order placed and payment confirmed" },
  { to: ["accepted"], hi: "कारीगर ने स्वीकार किया", en: "Artisan accepted the order" },
  { to: ["preparing"], hi: "सामान तैयार हो रहा है", en: "Product being prepared" },
  { to: ["ready_for_pickup", "pickup_scheduled"], hi: "पिकअप के लिए तैयार", en: "Ready for pickup" },
  { to: ["shipped"], hi: "कूरियर ने उठा लिया", en: "Picked up by courier" },
  { to: ["in_transit"], hi: "रास्ते में", en: "In transit" },
  { to: ["out_for_delivery"], hi: "डिलीवरी के लिए निकला", en: "Out for delivery" },
  { to: ["delivered", "completed"], hi: "डिलीवर हुआ", en: "Delivered" },
];

function Inner() {
  const L = useL();
  const lb = useLabel();
  const { id } = useParams<{ id: string }>();
  const sp = useSearchParams();
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState("");
  const [reason, setReason] = useState("");
  const [utr, setUtr] = useState("");
  const [showCancel, setShowCancel] = useState(false);

  const load = useCallback(async () => {
    const r = await api<Detail>(`/api/orders/${id}`);
    if (r.ok) { setD(r.data); setErr(""); } else setErr(r.status === 404 ? "nf" : "load");
  }, [id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { // pending payments settle by webhook: look again for a short while
    if (d?.order.status !== "pending_payment" || d.order.paymentMethod !== "razorpay") return;
    const t = setInterval(load, 6000);
    return () => clearInterval(t);
  }, [d?.order.status, d?.order.paymentMethod, load]);

  async function act(action: string, body: Record<string, unknown> = {}) {
    setBusy(action); setMsg("");
    const r = await api<{ action?: { type: string; url?: string; reason?: string } }>(`/api/orders/${id}/action`, { body: { action, ...body } });
    setBusy("");
    if (!r.ok) { setMsg(r.data.message ?? r.data.error ?? "error"); return false; }
    if (action === "retry_payment" && r.data.action?.type === "redirect" && r.data.action.url) { window.location.href = r.data.action.url; return true; }
    if (action === "retry_payment" && r.data.action?.type === "unavailable") setMsg(r.data.action.reason ?? "");
    await load();
    return true;
  }
  async function refresh() {
    setBusy("refresh");
    const r = await api<{ newEvents: number }>(`/api/orders/${id}/refresh-tracking`, { method: "POST", body: {} });
    setBusy("");
    setMsg(r.ok ? (r.data.newEvents ? L(`${r.data.newEvents} नए अपडेट मिले`, `${r.data.newEvents} new update(s)`) : L("कोई नया अपडेट नहीं", "No new updates")) : r.data.message ?? "");
    load();
  }

  if (err === "nf") return <Alert>{L("यह ऑर्डर नहीं मिला।", "Order not found.")}</Alert>;
  if (err) return <Alert>{L("लोड नहीं हो सका।", "Could not load.")} <button className="underline" onClick={load}>{L("फिर कोशिश", "Retry")}</button></Alert>;
  if (!d) return <Skeleton rows={4} />;
  const o = d.order;
  const item = o.items[0];
  const paymentQ = sp.get("payment");

  // Progress timeline: real history entries where they exist; remaining steps greyed out.
  const reached = new Set(d.history.map((h) => h.to));
  const ended = ["cancelled", "rejected", "refunded", "refund_initiated", "refund_processing"].some((s) => reached.has(s as OrderStatus));
  const steps = STEPS.map((s) => { const h = d.history.find((x) => s.to.includes(x.to)); return { s, h }; });
  const lastDone = Math.max(-1, ...steps.map((x, i) => (x.h ? i : -1)));
  const items = [
    ...steps.filter((x, i) => x.h || (!ended && i > lastDone)).map(({ s, h }, i, arr) => ({ title: L(s.hi, s.en), at: h?.createdAt, state: (h ? (arr.findIndex((y) => !y.h) === -1 && i === arr.length - 1 ? "done" : "done") : "todo") as "done" | "todo" })),
    ...d.history.filter((h) => ["rejected", "cancellation_requested", "cancelled", "delivery_failed", "refund_initiated", "refund_processing", "refunded", "dispute_opened", "dispute_resolved"].includes(h.to)).map((h) => ({ title: lb(STATUS_LABEL[h.to]), at: h.createdAt, state: (["rejected", "delivery_failed"].includes(h.to) ? "bad" : "done") as "bad" | "done", note: h.note })),
  ].sort((a, b) => (a.at && b.at ? Date.parse(a.at) - Date.parse(b.at) : a.at ? -1 : 1));
  const now = items.findIndex((i) => i.state === "todo");
  if (now > 0) items[now - 1] = { ...items[now - 1], state: "now" as never };

  return (
    <div className="space-y-5">
      <header className={`${card} flex gap-3`}>
        {o.snapshotImage ? <OrderImage orderId={o.id} productId={item.productId} className="h-24 w-24 shrink-0 rounded-xl object-cover" /> : <div className="h-24 w-24 shrink-0 rounded-xl bg-sand" />}
        <div className="min-w-0 flex-1 space-y-1">
          <h1 className="font-bold leading-snug">{L(item.title_hi, item.title_en)} × {item.quantity}</h1>
          <div className="text-xs text-muted">{o.id} · {day(o.createdAt)}</div>
          <div className="flex flex-wrap gap-2"><OrderPill status={o.status} /><PayPill status={d.order.paymentStatus as never} />{o.delayed && <Pill tone="warn">{L("देरी", "Delayed")}</Pill>}</div>
        </div>
      </header>

      {paymentQ === "confirmed" && <Alert tone="ok">{L("भुगतान की पुष्टि हो गई। धन्यवाद!", "Payment confirmed. Thank you!")}</Alert>}
      {paymentQ === "pending" && o.status === "pending_payment" && <Alert tone="warn">{L("आपका भुगतान जाँचा जा रहा है। यह पेज अपने-आप अपडेट होगा।", "We are verifying your payment. This page will update by itself.")}</Alert>}
      {paymentQ === "unverified" && <Alert tone="warn">{L("हम इस भुगतान को जाँच नहीं पाए। अगर पैसे कटे हैं तो नीचे शिकायत दर्ज कीजिए।", "We could not verify that payment. If money was deducted, raise a complaint below.")}</Alert>}
      {msg && <Alert tone="warn">{msg}</Alert>}

      {o.status === "pending_payment" && (
        <section className={`${card} space-y-3 border-clay`}>
          <h2 className="text-lg font-bold">{L("भुगतान बाक़ी है", "Payment needed")}</h2>
          {o.paymentMethod === "razorpay" && <>
            <p className="text-sm text-muted">{L("भुगतान पूरा होते ही ऑर्डर कारीगर को चला जाएगा। भुगतान न होने पर ऑर्डर अपने-आप रद्द हो जाता है।", "The order goes to the artisan as soon as payment is verified. Unpaid orders cancel automatically.")}</p>
            <button className={`${btnPrimary} w-full`} disabled={!!busy} onClick={() => act("retry_payment")}>{L("अभी भुगतान कीजिए", "Pay now")} · <Money paise={o.amounts.total} /></button>
          </>}
          {o.paymentMethod === "upi_direct" && d.upi && (d.payments[0]?.status === "verification_pending" ? (
            <Alert tone="info">{L(`आपका UTR ${d.payments[0].utr} कारीगर की पुष्टि के लिए भेजा गया है।`, `Your reference ${d.payments[0].utr} is with the artisan for confirmation.`)} {L("24 घंटे में पुष्टि न हो तो हमारी टीम देखेगी।", "If it is not confirmed within 24 hours our team will look into it.")}</Alert>
          ) : <>
            <Alert tone="warn">{L("यह सीधा भुगतान है। पैसा कारीगर को जाता है, आवाज़ दुकान को नहीं।", "This is a direct payment. The money goes to the artisan, not to Awaaz Dukaan.")}</Alert>
            <a className={`${btnDark} w-full`} href={d.upi.link}>{L(`UPI से ₹${d.upi.amountPaise / 100} दीजिए`, `Pay ₹${d.upi.amountPaise / 100} by UPI`)}</a>
            <p className="text-xs text-muted">{L("फ़ोन पर न खुले तो इस UPI ID पर भेजिए:", "If the button does not open, send to this UPI ID:")} <b>{d.upi.upiId}</b> ({d.upi.payee})</p>
            <label className="block text-sm font-semibold">{L("भुगतान के बाद UPI रेफ़रेंस (UTR, 12 अंक) डालिए", "After paying, enter the UPI reference (UTR, 12 digits)")}
              <input className={`${input} mt-1 font-normal`} inputMode="numeric" maxLength={12} value={utr} onChange={(e) => setUtr(e.target.value.replace(/\D/g, ""))} placeholder="412345678901" />
            </label>
            <button className={`${btnPrimary} w-full`} disabled={utr.length !== 12 || !!busy} onClick={() => act("upi_reference", { utr })}>{L("मैंने भुगतान कर दिया", "I have paid")}</button>
          </>)}
          {d.canCancel && <button className="text-sm font-semibold text-bad underline" onClick={() => act("cancel", { reason: "Cancelled before payment" })}>{L("ऑर्डर रद्द कीजिए", "Cancel this order")}</button>}
        </section>
      )}

      {o.status === "awaiting_acceptance" && <Alert tone="info">{L(`कारीगर को ${day(o.acceptBy, true)} तक स्वीकार या अस्वीकार करना है।`, `The artisan must accept or reject by ${day(o.acceptBy, true)}.`)}</Alert>}
      {o.dispatchBy && ["accepted", "preparing", "ready_for_pickup", "pickup_scheduled"].includes(o.status) && <Alert tone={o.delayed ? "warn" : "info"}>{o.delayed ? L(`कारीगर की वादा की गई तारीख़ (${day(o.dispatchBy)}) निकल गई है। आप नीचे से शिकायत दर्ज या रद्द करने का अनुरोध कर सकते हैं।`, `The artisan's promised date (${day(o.dispatchBy)}) has passed. You can raise a complaint or ask to cancel below.`) : L(`कारीगर ने ${day(o.dispatchBy)} तक भेजने का वादा किया है।`, `The artisan has promised to dispatch by ${day(o.dispatchBy)}.`)}</Alert>}
      {o.rejection && <Alert tone="warn">{L("कारीगर ने ऑर्डर अस्वीकार किया: ", "The artisan rejected the order: ")}{o.rejection.reason}</Alert>}
      {o.status === "cancellation_requested" && <Alert tone="info">{L("आपका रद्द करने का अनुरोध कारीगर के पास है। समय पर जवाब न मिले तो वह अपने-आप मंज़ूर हो जाता है।", "Your cancellation request is with the artisan. If they do not answer in time it is approved automatically.")}</Alert>}

      <section id="progress" className={card}>
        <h2 className="mb-3 text-lg font-bold">{L("ऑर्डर की प्रगति", "Order progress")}</h2>
        <Timeline items={items} />
      </section>

      <section id="tracking" className={`${card} space-y-3`}>
        <h2 className="text-lg font-bold">{L("शिपमेंट ट्रैकिंग", "Shipment tracking")}</h2>
        {!d.shipment ? <p className="text-sm text-muted">{L("शिपमेंट अभी बुक नहीं हुआ।", "A shipment has not been booked yet.")}</p> : <>
          <div className="text-sm"><b>{d.shipment.courierName}</b> · {L("ट्रैकिंग नंबर", "Tracking no.")} <b>{d.shipment.awb}</b>{d.shipment.expectedDelivery && <> · {L("अनुमानित", "Expected")} {day(d.shipment.expectedDelivery)}</>}</div>
          <Pill tone={d.tracking.verified ? "ok" : "warn"}>{d.tracking.verified ? L("कूरियर से सत्यापित", "Courier-verified") : L("कारीगर द्वारा दी गई जानकारी", "Seller-reported")}</Pill>
          {!d.tracking.verified && <p className="text-xs text-muted">{L("यह ट्रैकिंग कारीगर ने ख़ुद डाली है और कूरियर से जाँची नहीं गई। कूरियर की आधिकारिक साइट पर भी देखिए।", "This tracking was entered by the seller and is not verified by the courier. Check the courier's own site too.")}</p>}
          {d.shipment.trackingUrl && <a href={d.shipment.trackingUrl} target="_blank" rel="noopener noreferrer" className="block text-sm font-semibold text-indigo-deep underline">{L("कूरियर की आधिकारिक ट्रैकिंग खोलिए →", "Open the courier's official tracking page →")}</a>}
          {d.tracking.events.length ? <Timeline items={[...d.tracking.events].reverse().map((e, i) => ({ title: e.status, sub: e.location, at: e.at, state: i === 0 ? "now" : "done" }))} /> : <p className="text-sm text-muted">{L("अभी कोई ट्रैकिंग अपडेट नहीं।", "No tracking updates yet.")}</p>}
          {d.shipment && d.tracking.verified && <button className={btnGhost} disabled={busy === "refresh"} onClick={refresh}>{L("ताज़ा अपडेट लाइए", "Refresh tracking")}</button>}
        </>}
        {o.deliveryEvidence && <p className="text-xs text-muted">{L("डिलीवरी का रिकॉर्ड", "Delivery record")}: {o.deliveryEvidence.source.replace("_", " ")} · {day(o.deliveryEvidence.at, true)}</p>}
      </section>

      {d.canConfirmReceipt && (
        <section className={`${card} space-y-2`}>
          <h2 className="text-lg font-bold">{L("सामान मिल गया?", "Did you receive it?")}</h2>
          <p className="text-sm text-muted">{L("सब ठीक हो तो पुष्टि कीजिए। कोई समस्या हो तो नीचे शिकायत दर्ज कीजिए। पुष्टि के बाद भी तय समय तक समस्या बता सकते हैं।", "If all is well, confirm. If something is wrong, raise a complaint below. You can still report a problem within the review period after confirming.")}</p>
          <button className={`${btnPrimary} w-full`} disabled={!!busy} onClick={() => act("confirm_receipt")}>{L("हाँ, मुझे सामान मिल गया", "Yes, I received it")}</button>
        </section>
      )}

      <section className={`${card} space-y-1`}>
        <h2 className="text-lg font-bold">{L("भुगतान सारांश", "Payment summary")}</h2>
        <R l={L("उत्पाद", "Items")} p={o.amounts.subtotal} /><R l={L("शिपिंग", "Shipping")} p={o.amounts.shipping} />{o.amounts.tax > 0 && <R l={L("कर", "Tax")} p={o.amounts.tax} />}
        <div className="flex justify-between border-t border-line pt-2 font-bold"><span>{L("कुल", "Total")}</span><Money paise={o.amounts.total} /></div>
        {d.payments.map((p) => <div key={p.id} className="text-xs text-muted">{p.method === "upi_direct" ? L("सीधा UPI", "Direct UPI") : p.method === "cod" ? L("डिलीवरी पर नकद", "Cash on delivery") : L("ऑनलाइन", "Online")} · {p.status.replace(/_/g, " ")}{p.paidAt && ` · ${day(p.paidAt, true)}`}{p.verification !== "none" && ` · ${p.verification.replace(/_/g, " ")}`}</div>)}
      </section>

      {d.refunds.length > 0 && (
        <section id="refund" className={`${card} space-y-2`}>
          <h2 className="text-lg font-bold">{L("वापसी की स्थिति", "Refund status")}</h2>
          {d.refunds.map((r) => (
            <div key={r.id} className="space-y-1 rounded-xl bg-cream p-3 text-sm">
              <div className="flex justify-between font-semibold"><Money paise={r.amountPaise} /><Pill tone={r.status === "successful" ? "ok" : r.status === "failed" ? "bad" : "warn"}>{{ requested: L("शुरू", "Requested"), processing: L("जारी", "Processing"), successful: L("पूरी", "Completed"), failed: L("दिक़्क़त", "Problem") }[r.status]}</Pill></div>
              <div className="text-xs text-muted">{r.reason} · {day(r.createdAt)}</div>
              {r.reference && <div className="text-xs text-muted">{L("रेफ़रेंस", "Reference")}: {r.reference}</div>}
              {r.mode === "manual_upi" && r.status === "requested" && <p className="text-xs text-warn">{L("यह सीधे UPI भुगतान था, इसलिए कारीगर को पैसे भेजकर रेफ़रेंस दर्ज करना है। देर हो तो शिकायत दर्ज कीजिए।", "This was a direct UPI payment, so the artisan has to send the money back and record the reference. If it is delayed, raise a complaint.")}</p>}
              {r.status === "failed" && <p className="text-xs text-bad">{L("वापसी में दिक़्क़त आई। हमारी टीम को सूचना है।", "The refund hit a problem. Our team has been notified.")}</p>}
            </div>
          ))}
          <Link href={`/refunds/${o.id}`} className="text-sm font-semibold text-indigo-deep underline">{L("पूरा विवरण", "Full refund details")}</Link>
        </section>
      )}

      <section className={`${card} space-y-1 text-sm`}>
        <h2 className="text-lg font-bold">{L("कारीगर और पता", "Artisan and delivery address")}</h2>
        {d.artisan && <div><b>{d.artisan.name}</b> · {d.artisan.craft} · {d.artisan.district}{d.artisan.verified ? " ✓" : ""} · <Link href={`/s/${d.artisan.id}`} className="underline">{L("दुकान", "Shop")}</Link></div>}
        {d.address && <div className="text-muted">{d.address.fullName}, {d.address.house}, {d.address.street}, {d.address.city}, {d.address.district}, {d.address.state} {d.address.pin} · +{d.address.phone}</div>}
        <Link href={`/verify/${item.productId}`} className="font-semibold text-indigo-deep underline">{L("इस उत्पाद का सत्यापित रिकॉर्ड", "Verified record of this product")}</Link>
      </section>

      <section className={`${card} space-y-2`}>
        <h2 className="text-lg font-bold">{L("मदद और अनुरोध", "Help and requests")}</h2>
        {d.complaints.map((c) => <Link key={c.id} href={`/complaints/${c.id}`} className="flex items-center justify-between gap-2 rounded-xl border border-line p-3 text-sm"><span className="min-w-0 truncate"><b>{c.id}</b> · {c.summary}</span><ComplaintPill status={c.status} /></Link>)}
        {d.canComplain && <Link href={`/buyer-protection/new?order=${o.id}`} className={`${btnGhost} w-full`}>{L("शिकायत दर्ज कीजिए", "Raise a complaint")}</Link>}
        {d.canCancel && o.status !== "pending_payment" && !showCancel && <button className={`${btnGhost} w-full text-bad`} onClick={() => setShowCancel(true)}>{d.canCancel === "immediate" ? L("ऑर्डर रद्द कीजिए", "Cancel order") : L("रद्द करने का अनुरोध", "Request cancellation")}</button>}
        {showCancel && (
          <div className="space-y-2 rounded-xl bg-cream p-3">
            <p className="text-sm">{d.canCancel === "immediate" ? L("ऑर्डर तुरंत रद्द होगा और भुगतान वापसी शुरू होगी।", "The order is cancelled right away and your refund starts.") : L("अनुरोध कारीगर को जाएगा। वह जवाब न दे तो अपने-आप मंज़ूर हो जाएगा।", "The request goes to the artisan. If they do not answer it is approved automatically.")}</p>
            <input className={input} placeholder={L("कारण (ज़रूरी नहीं)", "Reason (optional)")} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} />
            <div className="flex gap-2"><button className={`${btnPrimary} flex-1`} disabled={!!busy} onClick={async () => { if (await act("cancel", { reason })) setShowCancel(false); }}>{L("हाँ, रद्द कीजिए", "Yes, cancel")}</button><button className={btnGhost} onClick={() => setShowCancel(false)}>{L("नहीं", "No")}</button></div>
          </div>
        )}
        <Link href="/government-help" className="block text-center text-sm font-semibold text-indigo-deep underline">{L("सरकारी उपभोक्ता और साइबर मदद", "Government consumer and cybercrime help")}</Link>
      </section>

      <details className={`${card} text-sm`}>
        <summary className="cursor-pointer font-semibold">{L("इस ऑर्डर पर लागू नियम", "Rules that apply to this order")}</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">{d.policy.map((p, i) => <li key={i}>{lb(p)}</li>)}</ul>
      </details>
    </div>
  );
}

const R = ({ l, p }: { l: string; p: number }) => <div className="flex justify-between text-sm"><span className="text-muted">{l}</span><Money paise={p} /></div>;
