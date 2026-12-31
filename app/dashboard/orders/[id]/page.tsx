"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import ArtisanGate from "@/components/commerce/ArtisanGate";
import { Alert, Back, ComplaintPill, Money, OrderImage, OrderPill, PayPill, Pill, Skeleton, Timeline, btnDark, btnGhost, btnPrimary, card, day, input, useL, useLabel } from "@/components/commerce/kit";
import { api, getArtisan } from "@/lib/commerce/client";
import { STATUS_LABEL } from "@/lib/commerce/labels";
import type { Address, ComplaintStatus, OrderHistory, OrderStatus, Refund } from "@/lib/commerce/types";

type Detail = {
  order: { id: string; status: OrderStatus; paymentStatus: never; paymentMethod: string; createdAt: string; items: { productId: string; title_hi: string; title_en: string; quantity: number; unitPricePaise: number }[]; amounts: { total: number; subtotal: number; shipping: number }; dispatchBy?: string; acceptBy: string; delayed: boolean; cancelRequest?: { reason: string }; snapshotImage: boolean };
  history: OrderHistory[];
  payments: { id: string; method: string; status: string; utr?: string; amountPaise: number }[];
  refunds: Refund[];
  buyer: { name: string; phone?: string } | null;
  address: Partial<Address> | null;
  addressFull: boolean;
  shipment: { courierName: string; awb: string; mode: "manual" | "api"; status: string; trackingUrl?: string; packagePhotoIds: string[] } | null;
  tracking: { events: { id: string; status: string; location?: string; at: string }[] };
  complaints: { id: string; category: string; status: ComplaintStatus; summary: string }[];
  couriers: { id: string; label: string; api: boolean }[];
  hasPickupAddress: boolean;
  defaultDispatchDays: number;
  maxDispatchDays: number;
};
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * 86400_000 + 5.5 * 3600_000).toISOString().slice(0, 10);

export default function ArtisanOrder() {
  const L = useL();
  return (
    <div className="space-y-4">
      <Back href="/dashboard/orders" label={L("सभी ऑर्डर", "All orders")} />
      <ArtisanGate>{() => <Inner />}</ArtisanGate>
    </div>
  );
}

function Inner() {
  const L = useL();
  const lb = useLabel();
  const { id } = useParams<{ id: string }>();
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState<{ tone: "bad" | "ok" | "warn"; text: string } | null>(null);
  const [busy, setBusy] = useState("");
  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");
  const [man, setMan] = useState({ courierName: "", awb: "", trackingUrl: "", expectedDelivery: "", handedOver: true });
  const [mode, setMode] = useState<"manual" | "api">("manual");
  const [quotes, setQuotes] = useState<{ courierId: string; courierName: string; ratePaise: number; etd?: string }[] | null>(null);
  const [utr, setUtr] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const r = await api<Detail>(`/api/artisan/orders/${id}`, { who: "artisan" });
    if (r.ok) { setD(r.data); setErr(""); setDate((x) => x || iso(r.data.defaultDispatchDays)); setMode(r.data.couriers.some((c) => c.api) ? "api" : "manual"); } else setErr(r.status === 404 ? "nf" : "load");
  }, [id]);
  useEffect(() => { load(); }, [load]);

  async function act(action: string, body: Record<string, unknown> = {}, okText?: string) {
    setBusy(action); setMsg(null);
    const r = await api<Record<string, unknown>>(`/api/artisan/orders/${id}/action`, { body: { action, ...body }, who: "artisan" });
    setBusy("");
    if (!r.ok) { setMsg({ tone: "bad", text: r.data.message ?? r.data.error ?? "error" }); return null; }
    if (okText) setMsg({ tone: "ok", text: okText });
    await load();
    return r.data;
  }
  async function getQuotes() {
    const r = await act("quote", { provider: "shiprocket" });
    if (r) setQuotes((r as { quotes: NonNullable<typeof quotes> }).quotes);
  }
  async function photo(files: FileList | null) {
    if (!files?.[0]) return;
    setBusy("photo");
    const fd = new FormData(); fd.append("file", files[0]);
    const r = await api(`/api/artisan/orders/${id}/package-photo`, { form: fd, who: "artisan" });
    setBusy("");
    setMsg(r.ok ? { tone: "ok", text: L("फ़ोटो जुड़ गई", "Photo added") } : { tone: "bad", text: r.data.message ?? r.data.error ?? "error" });
    if (r.ok) load();
  }

  if (err === "nf") return <Alert>{L("ऑर्डर नहीं मिला।", "Order not found.")}</Alert>;
  if (err) return <Alert>{L("लोड नहीं हो सका।", "Could not load.")} <button className="underline" onClick={load}>{L("फिर कोशिश", "Retry")}</button></Alert>;
  if (!d) return <Skeleton rows={4} />;
  const o = d.order;
  const it = o.items[0];
  const st = o.status;
  const pendingUpi = st === "pending_payment" && d.payments[0]?.status === "verification_pending";
  const manualRefunds = d.refunds.filter((r) => r.mode === "manual_upi" && r.status === "requested");
  const A = ({ a, children, kind = "dark", body, ok }: { a: string; children: React.ReactNode; kind?: "dark" | "primary" | "ghost"; body?: Record<string, unknown>; ok?: string }) => (
    <button className={`${kind === "dark" ? btnDark : kind === "primary" ? btnPrimary : btnGhost} w-full`} disabled={!!busy} onClick={() => act(a, body, ok)}>{busy === a ? "…" : children}</button>
  );

  return (
    <div className="space-y-4">
      <header className={`${card} flex gap-3`}>
        <OrderImage orderId={o.id} productId={it.productId} who="artisan" className="h-24 w-24 shrink-0 rounded-xl object-cover" />
        <div className="min-w-0 flex-1 space-y-1"><h1 className="font-bold leading-snug">{L(it.title_hi, it.title_en)} × {it.quantity}</h1><div className="text-xs text-muted">{o.id} · {day(o.createdAt)}</div><div className="font-bold text-clay"><Money paise={o.amounts.total} /></div><div className="flex flex-wrap gap-2"><OrderPill status={st} /><PayPill status={o.paymentStatus as never} />{o.delayed && <Pill tone="warn">{L("देरी", "Delayed")}</Pill>}</div></div>
      </header>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}

      {/* ---- the one thing to do next ---- */}
      {pendingUpi && (
        <section className={`${card} space-y-2 border-clay`}>
          <h2 className="text-lg font-bold">{L("भुगतान की पुष्टि कीजिए", "Confirm the payment")}</h2>
          <p className="text-sm">{L(`ख़रीदार के अनुसार उसने ₹${o.amounts.total / 100} UPI से दिए हैं। रेफ़रेंस (UTR): `, `The buyer says they paid ₹${o.amounts.total / 100} by UPI. Reference (UTR): `)}<b>{d.payments[0].utr}</b></p>
          <p className="text-xs text-muted">{L("अपना UPI ऐप / बैंक स्टेटमेंट देखिए। पैसे आए हों तभी “हाँ” दबाइए।", "Check your UPI app or bank statement. Tap “Yes” only if the money has arrived.")}</p>
          <div className="flex gap-2"><div className="flex-1"><A a="confirm_payment" kind="primary" body={{ received: true }} ok={L("भुगतान की पुष्टि हुई", "Payment confirmed")}>{L("हाँ, पैसे आ गए", "Yes, I received it")}</A></div><div className="flex-1"><A a="confirm_payment" kind="ghost" body={{ received: false }}>{L("पैसे नहीं मिले", "Not received")}</A></div></div>
        </section>
      )}

      {st === "awaiting_acceptance" && (
        <section className={`${card} space-y-3 border-clay`}>
          <h2 className="text-lg font-bold">{L("ऑर्डर स्वीकार कीजिए?", "Accept this order?")}</h2>
          <p className="text-sm text-muted">{L(`${day(o.acceptBy, true)} तक जवाब दीजिए, वरना ऑर्डर रद्द होकर ख़रीदार को पैसे वापस होंगे।`, `Reply by ${day(o.acceptBy, true)}, or the order is cancelled and the buyer refunded.`)}</p>
          <label className="block text-sm font-semibold">{L("आप कब तक भेज देंगे? (ख़रीदार को दिखेगी)", "When will you dispatch it? (shown to the buyer)")}
            <input type="date" className={`${input} mt-1 font-normal`} value={date} min={iso(0)} max={iso(d.maxDispatchDays)} onChange={(e) => setDate(e.target.value)} />
          </label>
          <A a="accept" kind="primary" body={{ dispatchDate: date }} ok={L("ऑर्डर स्वीकार हुआ", "Order accepted")}>{L("स्वीकार कीजिए", "Accept order")}</A>
          <details className="rounded-xl border border-line p-3"><summary className="cursor-pointer text-sm font-semibold text-bad">{L("अस्वीकार कीजिए", "Reject this order")}</summary>
            <div className="mt-2 space-y-2"><input className={input} placeholder={L("कारण (ज़रूरी)", "Reason (required)")} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} /><A a="reject" kind="ghost" body={{ reason }}>{L("अस्वीकार करें और पैसे वापस करें", "Reject and refund buyer")}</A></div></details>
        </section>
      )}

      {st === "accepted" && <section className={`${card} space-y-2`}><h2 className="text-lg font-bold">{L("तैयारी शुरू कीजिए", "Start preparing")}</h2><A a="prepare" kind="primary">{L("मैंने तैयारी शुरू कर दी", "I have started preparing")}</A></section>}

      {st === "preparing" && (
        <section className={`${card} space-y-2`}>
          <h2 className="text-lg font-bold">{L("पिकअप के लिए तैयार?", "Ready for pickup?")}</h2>
          {!d.hasPickupAddress && <Alert tone="warn">{L("पहले अपना पिकअप पता जोड़िए।", "Add your pickup address first.")} <Link href="/dashboard/order-settings" className="font-bold underline">{L("ऑर्डर सेटिंग", "Order settings")}</Link></Alert>}
          <A a="ready" kind="primary" ok={L("पिकअप के लिए तैयार दर्ज हुआ", "Marked ready for pickup")}>{L("सामान पैक है, पिकअप के लिए तैयार", "Packed and ready for pickup")}</A>
        </section>
      )}

      {st === "ready_for_pickup" && (
        <section className={`${card} space-y-3`}>
          <h2 className="text-lg font-bold">{L("शिपमेंट बुक कीजिए", "Book the shipment")}</h2>
          <div role="group" className="flex overflow-hidden rounded-full border border-line text-sm font-semibold">
            {d.couriers.some((c) => c.api) && <button aria-pressed={mode === "api"} onClick={() => setMode("api")} className={`min-h-10 flex-1 ${mode === "api" ? "bg-indigo-deep text-white" : "bg-white"}`}>{L("कूरियर से बुक", "Book with courier")}</button>}
            <button aria-pressed={mode === "manual"} onClick={() => setMode("manual")} className={`min-h-10 flex-1 ${mode === "manual" ? "bg-indigo-deep text-white" : "bg-white"}`}>{L("मैंने ख़ुद बुक किया", "I booked it myself")}</button>
          </div>
          {mode === "api" ? (
            <div className="space-y-2">
              {!quotes ? <button className={`${btnDark} w-full`} disabled={!!busy} onClick={getQuotes}>{busy === "quote" ? "…" : L("कूरियर और दाम देखिए", "See couriers and prices")}</button> : quotes.length === 0 ? <Alert tone="warn">{L("इस रूट पर कोई कूरियर उपलब्ध नहीं।", "No courier is available for this route.")}</Alert> : (
                <ul className="space-y-2">{quotes.map((q) => <li key={q.courierId} className="flex items-center justify-between gap-2 rounded-xl border border-line p-3 text-sm"><span><b>{q.courierName}</b>{q.etd && <span className="block text-xs text-muted">{L("अनुमानित", "ETA")}: {q.etd}</span>}</span><span className="flex items-center gap-2"><Money paise={q.ratePaise} className="font-bold" /><button className={`${btnPrimary} !min-h-9 !px-3`} disabled={!!busy} onClick={() => act("book_api", { provider: "shiprocket", courierId: q.courierId }, L("शिपमेंट बुक हुआ", "Shipment booked"))}>{L("बुक", "Book")}</button></span></li>)}</ul>
              )}
              <p className="text-xs text-muted">{L("असली बुकिंग तभी होती है जब कूरियर पुष्टि कर दे। कुछ गड़बड़ हो तो यहाँ साफ़ संदेश दिखेगा।", "A booking is only recorded when the courier confirms it. If anything fails you will see a clear message here.")}</p>
            </div>
          ) : (
            <div className="space-y-2">
              <input className={input} placeholder={L("कूरियर का नाम (जैसे India Post, DTDC)", "Courier name (e.g. India Post, DTDC)")} value={man.courierName} onChange={(e) => setMan({ ...man, courierName: e.target.value })} maxLength={60} />
              <input className={input} placeholder={L("ट्रैकिंग / AWB नंबर", "Tracking / AWB number")} value={man.awb} onChange={(e) => setMan({ ...man, awb: e.target.value.trim() })} maxLength={40} autoCapitalize="characters" />
              <input className={input} placeholder={L("कूरियर की ट्रैकिंग लिंक (ज़रूरी नहीं)", "Courier tracking link (optional)")} value={man.trackingUrl} onChange={(e) => setMan({ ...man, trackingUrl: e.target.value })} inputMode="url" />
              <label className="block text-sm font-semibold">{L("अनुमानित डिलीवरी (ज़रूरी नहीं)", "Expected delivery (optional)")}<input type="date" className={`${input} mt-1 font-normal`} min={iso(0)} value={man.expectedDelivery} onChange={(e) => setMan({ ...man, expectedDelivery: e.target.value })} /></label>
              <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="h-5 w-5 accent-clay" checked={man.handedOver} onChange={(e) => setMan({ ...man, handedOver: e.target.checked })} />{L("पार्सल कूरियर को दे दिया है", "I have already handed the parcel to the courier")}</label>
              <p className="text-xs text-muted">{L("यह जानकारी ख़रीदार को “कारीगर द्वारा दी गई” के रूप में दिखेगी, कूरियर-सत्यापित नहीं।", "The buyer will see this as “seller-reported”, not courier-verified.")}</p>
              <A a="book_manual" kind="primary" body={{ ...man, trackingUrl: man.trackingUrl || undefined, expectedDelivery: man.expectedDelivery || undefined }} ok={L("दर्ज हो गया", "Saved")}>{L("शिपमेंट दर्ज कीजिए", "Save shipment")}</A>
            </div>
          )}
        </section>
      )}

      {st === "pickup_scheduled" && d.shipment && (
        <section className={`${card} space-y-2`}>
          <h2 className="text-lg font-bold">{L("पिकअप तय है", "Pickup scheduled")}</h2>
          <p className="text-sm text-muted">{d.shipment.mode === "api" ? L("कूरियर के पिकअप करते ही स्थिति अपने-आप बदलेगी। आप चाहें तो हाथ से भी दर्ज कर सकते हैं।", "The status updates itself when the courier picks it up. You can also record it by hand.") : ""}</p>
          <A a="mark_shipped" kind="primary" ok={L("भेजा गया दर्ज हुआ", "Marked shipped")}>{L("पार्सल कूरियर को दे दिया", "Parcel handed to the courier")}</A>
        </section>
      )}

      {["shipped", "in_transit", "out_for_delivery"].includes(st) && d.shipment?.mode === "manual" && (
        <section className={`${card} space-y-2`}>
          <h2 className="text-lg font-bold">{L("प्रगति दर्ज कीजिए", "Record progress")}</h2>
          <p className="text-xs text-muted">{L("“डिलीवर हुआ” आप ख़ुद दर्ज नहीं कर सकते: वह कूरियर, ख़रीदार या हमारी टीम की पुष्टि से होता है।", "You cannot mark “delivered” yourself: that comes from the courier, the buyer or our team.")}</p>
          {st === "shipped" && <A a="track_update" kind="ghost" body={{ step: "in_transit" }}>{L("रास्ते में है", "It is in transit")}</A>}
          {st !== "out_for_delivery" && <A a="track_update" kind="ghost" body={{ step: "out_for_delivery" }}>{L("डिलीवरी के लिए निकला", "It is out for delivery")}</A>}
        </section>
      )}

      {st === "cancellation_requested" && (
        <section className={`${card} space-y-2 border-clay`}>
          <h2 className="text-lg font-bold">{L("ख़रीदार ने रद्द करने को कहा", "The buyer asked to cancel")}</h2>
          <p className="text-sm">{o.cancelRequest?.reason}</p>
          <p className="text-xs text-muted">{L("जवाब न दें तो समय बाद अपने-आप मंज़ूर हो जाएगा।", "If you do not answer, it is approved automatically after a while.")}</p>
          <div className="flex gap-2"><div className="flex-1"><A a="cancel_response" kind="primary" body={{ approve: true }}>{L("मंज़ूर", "Approve")}</A></div><div className="flex-1"><A a="cancel_response" kind="ghost" body={{ approve: false, note: reason }}>{L("अस्वीकार", "Decline")}</A></div></div>
          <input className={input} placeholder={L("अस्वीकार करने का कारण", "Reason if declining")} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} />
        </section>
      )}

      {manualRefunds.map((r) => (
        <section key={r.id} className={`${card} space-y-2 border-clay`}>
          <h2 className="text-lg font-bold">{L("वापसी भेजिए", "Send the refund")}</h2>
          <p className="text-sm">{L(`ख़रीदार को ₹${r.amountPaise / 100} UPI से वापस भेजिए, फिर उसका UTR यहाँ दर्ज कीजिए।`, `Send ₹${r.amountPaise / 100} back to the buyer by UPI, then record the UTR here.`)}</p>
          <p className="text-xs text-muted">{r.reason}</p>
          {d.address?.phone && <p className="text-xs">{L("ख़रीदार का मोबाइल", "Buyer's mobile")}: +{d.address.phone}</p>}
          <input className={input} inputMode="numeric" maxLength={12} placeholder="UTR (12)" value={utr[r.id] ?? ""} onChange={(e) => setUtr({ ...utr, [r.id]: e.target.value.replace(/\D/g, "") })} />
          <A a="record_refund" kind="primary" body={{ refundId: r.id, utr: utr[r.id] }} ok={L("वापसी दर्ज हुई", "Refund recorded")}>{L("मैंने वापसी भेज दी", "I sent the refund")}</A>
        </section>
      ))}

      {d.shipment && ["pickup_scheduled", "shipped", "in_transit", "out_for_delivery"].includes(st) && (
        <section className={`${card} space-y-2`}>
          <h2 className="text-lg font-bold">{L("पैकेट की फ़ोटो", "Package photos")}</h2>
          <p className="text-xs text-muted">{L("भेजने से पहले पैकेट और उस पर लगे लेबल की फ़ोटो लीजिए। विवाद होने पर यह आपका सबूत बनती है।", "Photograph the sealed parcel and its label before it leaves. If there is a dispute, this is your proof.")}</p>
          <p className="text-sm">{L("अब तक", "So far")}: {d.shipment.packagePhotoIds.length}/6</p>
          <label className={`${btnGhost} w-full cursor-pointer`}>{busy === "photo" ? "…" : L("+ फ़ोटो जोड़िए", "+ Add photo")}<input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={(e) => { photo(e.target.files); e.target.value = ""; }} /></label>
        </section>
      )}

      {["accepted", "preparing", "ready_for_pickup"].includes(st) && (
        <details className="rounded-2xl border border-line bg-white p-3"><summary className="cursor-pointer text-sm font-semibold text-bad">{L("मैं यह ऑर्डर पूरा नहीं कर सकता", "I cannot fulfil this order")}</summary>
          <div className="mt-2 space-y-2"><p className="text-xs text-muted">{L("ख़रीदार को पूरे पैसे वापस होंगे। बार-बार रद्द करना हमारी टीम को दिखता है।", "The buyer is refunded in full. Repeated cancellations are visible to our team.")}</p><input className={input} placeholder={L("कारण (ज़रूरी)", "Reason (required)")} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} /><A a="cancel" kind="ghost" body={{ reason }}>{L("ऑर्डर रद्द करें", "Cancel and refund buyer")}</A></div></details>
      )}

      <section className={`${card} space-y-1 text-sm`}>
        <h2 className="text-lg font-bold">{L("ख़रीदार और डिलीवरी पता", "Buyer and delivery address")}</h2>
        {d.buyer && <div><b>{d.buyer.name}</b>{d.buyer.phone && <> · <a className="underline" href={`tel:+${d.buyer.phone}`}>+{d.buyer.phone}</a></>}</div>}
        {d.address && (d.addressFull ? <div>{d.address.house}, {d.address.street}, {d.address.city}, {d.address.district}, {d.address.state} {d.address.pin}{(d.address as { instructions?: string }).instructions && <div className="text-muted">{L("निर्देश", "Note")}: {(d.address as { instructions?: string }).instructions}</div>}</div> : <div className="text-muted">{d.address.city}, {d.address.district}, {d.address.state} {d.address.pin}</div>)}
        {!d.addressFull && <p className="text-xs text-muted">{L("पूरा पता और मोबाइल ऑर्डर स्वीकार करने के बाद दिखेगा।", "The full address and mobile number appear after you accept the order.")}</p>}
        {o.dispatchBy && <p className="text-xs text-muted">{L("भेजने की तारीख़", "Dispatch by")}: {day(o.dispatchBy)}</p>}
      </section>

      {d.shipment && (
        <section className={`${card} space-y-2 text-sm`}>
          <h2 className="text-lg font-bold">{L("ट्रैकिंग", "Tracking")}</h2>
          <div><b>{d.shipment.courierName}</b> · {d.shipment.awb} · <Pill tone={d.shipment.mode === "api" ? "ok" : "warn"}>{d.shipment.mode === "api" ? L("कूरियर-सत्यापित", "Courier-verified") : L("मैनुअल", "Manual")}</Pill></div>
          {d.shipment.trackingUrl && <a className="font-semibold text-indigo-deep underline" href={d.shipment.trackingUrl} target="_blank" rel="noopener noreferrer">{L("कूरियर साइट पर देखिए ↗", "Open courier tracking ↗")}</a>}
          {d.tracking.events.length > 0 && <Timeline items={[...d.tracking.events].reverse().map((e, i) => ({ title: e.status, sub: e.location, at: e.at, state: i === 0 ? "now" : "done" }))} />}
        </section>
      )}

      {d.complaints.length > 0 && <section className={`${card} space-y-2`}><h2 className="text-lg font-bold">{L("शिकायतें", "Complaints")}</h2>{d.complaints.map((c) => <Link key={c.id} href={`/complaints/${c.id}`} className="flex items-center justify-between gap-2 rounded-xl border border-line p-3 text-sm"><span className="min-w-0 truncate"><b>{c.id}</b> · {c.summary}</span><ComplaintPill status={c.status} /></Link>)}</section>}

      <section className={card}>
        <h2 className="mb-3 text-lg font-bold">{L("ऑर्डर का इतिहास", "Order history")}</h2>
        <Timeline items={d.history.map((h) => ({ title: lb(STATUS_LABEL[h.to]), sub: h.note, at: h.createdAt, state: "done" as const, note: `${h.actorRole}${h.actorName ? ` · ${h.actorName}` : ""}` }))} />
      </section>
      <p className="text-center text-xs text-muted">{getArtisan()?.id}</p>
    </div>
  );
}
