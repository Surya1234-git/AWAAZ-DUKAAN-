"use client";
import Link from "next/link";
import { Suspense, useCallback, useEffect, useState } from "react";
import { formatInr } from "@/lib/commerce/money";
import { STATUS_LABEL, COMPLAINT_STATUS_LABEL, PAYMENT_LABEL } from "@/lib/commerce/labels";
import { COMPLAINT_STATUSES, ORDER_STATUSES } from "@/lib/commerce/types";
import type { AuditEntry, ComplaintMessage, Evidence, Order, OrderHistory, Refund, Resolution, Settlement } from "@/lib/commerce/types";

// Operations desk for cooperative officers. English only, dense on purpose. Every write here is recorded in the audit log.
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const TABS = ["overview", "orders", "shipments", "complaints", "payments", "artisans", "buyers", "alerts"] as const;
type Tab = (typeof TABS)[number];
const TAB_LABEL: Record<Tab, string> = { overview: "Overview", orders: "Orders", shipments: "Shipments", complaints: "Complaints", payments: "Payments & Refunds", artisans: "Artisans", buyers: "Buyers", alerts: "Alerts" };
const inp = "w-full rounded-lg border border-line bg-white px-3 py-2 text-sm";
const bt = "inline-flex min-h-10 items-center justify-center rounded-full px-4 text-sm font-semibold disabled:opacity-50";
const day = (s?: string) => (s ? new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "-");

export default function AdminCommerce() {
  return <Suspense fallback={<p>Loading…</p>}><Desk /></Suspense>;
}

function Desk() {
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [ok, setOk] = useState(false);
  const [tab, setTab] = useState<Tab>("overview");
  const [open, setOpen] = useState<{ kind: "order" | "complaint"; id: string } | null>(null);
  const [filter, setFilter] = useState<Json>({});
  const [err, setErr] = useState("");

  useEffect(() => {
    try {
      // Restore a session from this tab, once, on load. (Not on every keystroke in the key field.)
      const k = sessionStorage.getItem("awaaz.adminKey") ?? "";
      setKey(k);
      setName(sessionStorage.getItem("awaaz.adminName") ?? "");
      if (k) fetch("/api/admin/commerce?view=overview", { headers: { "x-admin-key": k } }).then((r) => r.ok && setOk(true)).catch(() => {});
    } catch { /* ignore */ }
    const q = new URLSearchParams(location.search);
    if (q.get("order")) setOpen({ kind: "order", id: q.get("order")! });
    if (q.get("complaint")) setOpen({ kind: "complaint", id: q.get("complaint")! });
    if (q.get("artisan")) { setTab("orders"); setFilter({ artisanId: q.get("artisan") }); }
  }, []);

  const headers = useCallback((): Record<string, string> => ({ "x-admin-key": key, "x-admin-name": name || "admin", "content-type": "application/json" }), [key, name]);
  const get = useCallback(async (qs: string): Promise<Json> => {
    const r = await fetch(`/api/admin/commerce?${qs}`, { headers: headers() });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.message ?? j.error ?? String(r.status));
    return j;
  }, [headers]);
  const post = useCallback(async (body: Json): Promise<Json> => {
    const r = await fetch("/api/admin/commerce", { method: "POST", headers: headers(), body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.message ?? j.error ?? String(r.status));
    return j;
  }, [headers]);

  async function login(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    try { await get("view=overview"); sessionStorage.setItem("awaaz.adminKey", key); sessionStorage.setItem("awaaz.adminName", name); setOk(true); } catch (x) { setErr((x as Error).message === "auth_required" ? "Wrong admin key." : (x as Error).message); }
  }

  if (!ok) {
    return (
      <form onSubmit={login} className="mx-auto max-w-sm space-y-3 rounded-2xl border border-line bg-white p-5">
        <h1 className="text-xl font-bold">Orders & Complaints desk</h1>
        <input className={inp} type="password" placeholder="Admin key" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" />
        <input className={inp} placeholder="Your name (recorded on every action)" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
        {err && <p role="alert" className="text-sm text-bad">{err}</p>}
        <button className={`${bt} w-full bg-clay text-white`}>Open</button>
        <p className="text-xs text-muted">The admin key is shared, so the name you type is self-declared: it is recorded, not verified.</p>
        <Link href="/admin" className="text-xs underline">← Artisan verification console</Link>
      </form>
    );
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold">Orders & Complaints</h1><span className="text-xs text-muted">Signed in as {name || "admin"} · <Link href="/admin" className="underline">Artisan console</Link> · <button className="underline" onClick={() => { sessionStorage.clear(); setOk(false); setKey(""); }}>Sign out</button></span></div>
      <div className="-mx-4 overflow-x-auto px-4"><nav className="flex w-max gap-2" aria-label="Sections">{TABS.map((t) => <button key={t} aria-current={tab === t} onClick={() => { setTab(t); setOpen(null); if (t !== "orders") setFilter({}); }} className={`min-h-10 whitespace-nowrap rounded-full border px-4 text-sm font-semibold ${tab === t ? "border-indigo-deep bg-indigo-deep text-white" : "border-line bg-white"}`}>{TAB_LABEL[t]}</button>)}</nav></div>
      {open?.kind === "order" ? <OrderPanel id={open.id} get={get} post={post} close={() => setOpen(null)} openComplaint={(id) => setOpen({ kind: "complaint", id })} />
        : open?.kind === "complaint" ? <ComplaintPanel id={open.id} get={get} post={post} headers={headers} close={() => setOpen(null)} openOrder={(id) => setOpen({ kind: "order", id })} />
        : <TabBody tab={tab} get={get} post={post} filter={filter} setFilter={setFilter} setTab={setTab} open={setOpen} />}
    </div>
  );
}

type Api = { get: (q: string) => Promise<Json>; post: (b: Json) => Promise<Json> };

function useLoad(get: Api["get"], qs: string) {
  // Data is stored together with the query it answers, so a tab never renders another tab's payload while its own is loading.
  const [state, setState] = useState<{ qs: string; d?: Json; err?: string }>({ qs: "" });
  const reload = useCallback(() => {
    get(qs).then((d) => setState({ qs, d })).catch((e) => setState({ qs, err: e.message }));
  }, [get, qs]);
  useEffect(() => { reload(); }, [reload]);
  const cur = state.qs === qs ? state : { qs };
  return { d: cur.d ?? null, err: cur.err ?? "", reload };
}

function TabBody({ tab, get, post, filter, setFilter, setTab, open }: Api & { tab: Tab; filter: Json; setFilter: (f: Json) => void; setTab: (t: Tab) => void; open: (o: { kind: "order" | "complaint"; id: string }) => void }) {
  const [sweep, setSweep] = useState("");
  const qs = tab === "orders" ? "view=orders&" + new URLSearchParams(Object.entries(filter).filter(([, v]) => v).map(([k, v]) => [k, String(v)])).toString() : tab === "complaints" ? "view=complaints" + (filter.cstatus ? `&status=${filter.cstatus}` : "") : tab === "alerts" ? "view=notifications" : `view=${tab}`;
  const { d, err, reload } = useLoad(get, qs);
  if (err) return <p role="alert" className="text-bad">{err}</p>;
  if (!d) return <p className="text-muted">Loading…</p>;

  if (tab === "overview") {
    const o = d.overview as Json;
    const tiles: [string, string | number, boolean?][] = [["Total orders", o.totalOrders], ["Payments received", formatInr(o.paymentsReceivedPaise)], ["Awaiting acceptance", o.awaitingAcceptance], ["Accepted, not yet shipped", o.notDispatched], ["Delayed", o.delayed, o.delayed > 0], ["In transit", o.inTransit], ["Delivered", o.delivered], ["Cancelled", o.cancelled], ["Refunds pending", o.refundsPending, o.refundsPending > 0], ["Open complaints", o.openComplaints, o.openComplaints > 0], ["Escalated complaints", o.escalatedComplaints, o.escalatedComplaints > 0], ["Resolved complaints", o.resolvedComplaints]];
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{tiles.map(([l, n, hot]) => <div key={l} className={`rounded-2xl border bg-white p-3 text-center ${hot ? "border-clay" : "border-line"}`}><div className={`text-2xl font-bold ${hot ? "text-clay" : ""}`}>{n}</div><div className="text-xs text-muted">{l}</div></div>)}</div>
        <div className="rounded-2xl border border-line bg-white p-4 text-sm">
          <h2 className="font-bold">Integrations on this server</h2>
          <ul className="mt-1 space-y-1">
            <li>Payment gateway: {d.config.gateway ? <b className="text-leaf">Razorpay configured</b> : <b className="text-warn">Not configured. Only direct UPI (unverified by us) and COD (if enabled) are available.</b>}</li>
            <li>Couriers: {d.config.couriers.map((c: Json) => c.label).join(", ")}</li>
            <li>Database: {d.config.db === "supabase" ? "Supabase" : "Local files (development only)"}</li>
          </ul>
          <button className={`${bt} mt-3 border border-line`} onClick={async () => { try { setSweep(JSON.stringify((await post({ action: "run_sweeps" })).report)); reload(); } catch (e) { setSweep((e as Error).message); } }}>Run deadline checks now</button>
          {sweep && <pre className="mt-2 overflow-x-auto rounded bg-sand p-2 text-xs">{sweep}</pre>}
        </div>
      </div>
    );
  }
  if (tab === "orders") {
    const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setFilter({ ...filter, [k]: e.target.value });
    return (
      <div className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <input className={inp} placeholder="Order ID" value={filter.q ?? ""} onChange={set("q")} />
          <input className={inp} placeholder="Artisan ID" value={filter.artisanId ?? ""} onChange={set("artisanId")} />
          <input className={inp} placeholder="Buyer ID" value={filter.buyerId ?? ""} onChange={set("buyerId")} />
          <select className={inp} value={filter.status ?? ""} onChange={set("status")}><option value="">Any delivery status</option>{ORDER_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s].en}</option>)}</select>
          <select className={inp} value={filter.paymentStatus ?? ""} onChange={set("paymentStatus")}><option value="">Any payment status</option>{Object.entries(PAYMENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v.en}</option>)}</select>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={filter.delayed === "1"} onChange={(e) => setFilter({ ...filter, delayed: e.target.checked ? "1" : "" })} />Delayed only</label>
        </div>
        <Table cols={["Order", "Product", "Artisan", "Buyer", "Total", "Status", "Payment", "Created"]} rows={(d.orders as Json[]).map((o) => ({ key: o.id, go: () => open({ kind: "order", id: o.id }), cells: [o.id + (o.delayed ? " ⚠" : ""), o.title_en, o.artisanId, o.buyerId, formatInr(o.totalPaise), STATUS_LABEL[o.status as Order["status"]].en, PAYMENT_LABEL[o.paymentStatus as keyof typeof PAYMENT_LABEL]?.en, day(o.createdAt)] }))} empty="No orders match." />
      </div>
    );
  }
  if (tab === "shipments") return <Table cols={["Order", "Courier", "AWB", "Status", "Expected", "Artisan"]} rows={(d.shipments as Json[]).map((o) => ({ key: o.id, go: () => open({ kind: "order", id: o.id }), cells: [o.id, o.courierName, o.awb, STATUS_LABEL[o.status as Order["status"]].en, day(o.expectedDelivery), o.artisanId] }))} empty="No shipments yet." />;
  if (tab === "complaints") return (
    <div className="space-y-3">
      <select className={`${inp} max-w-xs`} value={filter.cstatus ?? ""} onChange={(e) => setFilter({ ...filter, cstatus: e.target.value })}><option value="">All statuses</option>{COMPLAINT_STATUSES.map((s) => <option key={s} value={s}>{COMPLAINT_STATUS_LABEL[s].en}</option>)}</select>
      <Table cols={["Complaint", "Category", "Summary", "Status", "Assigned", "Order", "Created"]} rows={(d.complaints as Json[]).map((c) => ({ key: c.id, go: () => open({ kind: "complaint", id: c.id }), cells: [c.id, c.categoryLabel, c.summary, c.statusLabel, c.assignedTo ?? "-", c.orderId ?? "-", day(c.createdAt)] }))} empty="No complaints." />
    </div>
  );
  if (tab === "payments") return <Payments d={d} post={post} reload={reload} open={open} />;
  if (tab === "artisans" || tab === "buyers") return <Table cols={[tab === "artisans" ? "Artisan" : "Buyer", "Orders", "Delayed", "Cancelled", "Complaints", "Value"]} rows={(d.rows as Json[]).map((r) => ({ key: r.id, go: () => { setFilter(tab === "artisans" ? { artisanId: r.id } : { buyerId: r.id }); setTab("orders"); }, cells: [r.id, r.orders, r.delayed, r.cancelled, r.complaints, formatInr(r.totalPaise)] }))} empty="Nothing yet." />;
  return (
    <ul className="space-y-2">{(d.notifications as Json[]).map((n) => <li key={n.id}><Link href={n.link ?? "#"} className={`block rounded-xl border bg-white p-3 text-sm ${n.read ? "border-line" : "border-clay"}`}><b>{n.title.en}</b> <span className="text-xs text-muted">{day(n.createdAt)}</span><br />{n.body.en}</Link></li>)}{(d.notifications as Json[]).length === 0 && <li className="text-muted">No alerts.</li>}</ul>
  );
}

function Table({ cols, rows, empty }: { cols: string[]; rows: { key: string; go?: () => void; cells: (string | number | undefined)[] }[]; empty: string }) {
  if (!rows.length) return <p className="text-muted">{empty}</p>;
  return (
    <div className="overflow-x-auto rounded-2xl border border-line bg-white"><table className="w-full min-w-[640px] text-left text-sm"><thead className="bg-sand text-xs uppercase text-muted"><tr>{cols.map((c) => <th key={c} className="px-3 py-2">{c}</th>)}</tr></thead>
      <tbody>{rows.map((r) => <tr key={r.key} tabIndex={0} onClick={r.go} onKeyDown={(e) => e.key === "Enter" && r.go?.()} className="cursor-pointer border-t border-line hover:bg-cream">{r.cells.map((c, i) => <td key={i} className="max-w-[220px] truncate px-3 py-2">{c}</td>)}</tr>)}</tbody></table></div>
  );
}

function Payments({ d, post, reload, open }: { d: Json; post: Api["post"]; reload: () => void; open: (o: { kind: "order" | "complaint"; id: string }) => void }) {
  const [msg, setMsg] = useState("");
  const [utr, setUtr] = useState<Record<string, string>>({});
  const [ref, setRef] = useState<Record<string, string>>({});
  const run = async (b: Json) => { try { await post(b); setMsg("Done."); reload(); } catch (e) { setMsg((e as Error).message); } };
  return (
    <div className="space-y-5">
      {msg && <p role="status" className="rounded-lg bg-sand px-3 py-2 text-sm">{msg}</p>}
      <section><h2 className="mb-2 font-bold">Refunds</h2>
        {(d.refunds as Refund[]).length === 0 ? <p className="text-muted">None.</p> : <ul className="space-y-2">{(d.refunds as Refund[]).map((r) => (
          <li key={r.id} className="rounded-xl border border-line bg-white p-3 text-sm"><div className="flex flex-wrap items-center justify-between gap-2"><span><b>{r.id}</b> · <button className="underline" onClick={() => open({ kind: "order", id: r.orderId })}>{r.orderId}</button> · {formatInr(r.amountPaise)} · {r.mode === "gateway" ? "gateway" : "seller by UPI"}</span><b className={r.status === "failed" ? "text-bad" : r.status === "successful" ? "text-leaf" : "text-warn"}>{r.status}</b></div>
            <div className="text-xs text-muted">{r.reason}{r.failureReason ? ` · ${r.failureReason}` : ""}</div>
            {r.status === "failed" && <button className={`${bt} mt-2 border border-line`} onClick={() => run({ action: "retry_refund", refundId: r.id })}>Retry refund</button>}
            {r.mode === "manual_upi" && r.status === "requested" && <div className="mt-2 flex gap-2"><input className={inp} inputMode="numeric" maxLength={12} placeholder="UTR proving the artisan refunded" value={utr[r.id] ?? ""} onChange={(e) => setUtr({ ...utr, [r.id]: e.target.value.replace(/\D/g, "") })} /><button className={`${bt} bg-indigo-deep text-white`} onClick={() => run({ action: "record_refund", refundId: r.id, utr: utr[r.id] })}>Record</button></div>}
          </li>))}</ul>}
      </section>
      <section><h2 className="mb-2 font-bold">Settlement ledger</h2>
        <p className="mb-2 text-xs text-muted">A record of what each artisan is owed. Releasing means you moved the money outside this system and are logging the reference.</p>
        <Table cols={["Order", "Artisan", "Mode", "Status", "Gross", "Fee", "Refunded", "Payable"]} rows={(d.settlements as Settlement[]).map((s) => ({ key: s.id, go: () => open({ kind: "order", id: s.orderId }), cells: [s.orderId, s.artisanId, s.mode.replace(/_/g, " "), s.status.replace(/_/g, " "), formatInr(s.grossPaise), formatInr(s.platformFeePaise), formatInr(s.refundedPaise), formatInr(s.payablePaise)] }))} empty="No settlements." />
        {(d.settlements as Settlement[]).filter((s) => s.status === "eligible").map((s) => <div key={s.id} className="mt-2 flex gap-2"><input className={inp} placeholder={`Transfer reference for ${s.orderId}`} value={ref[s.id] ?? ""} onChange={(e) => setRef({ ...ref, [s.id]: e.target.value })} /><button className={`${bt} bg-indigo-deep text-white`} onClick={() => run({ action: "release_settlement", id: s.orderId, reference: ref[s.id] })}>Mark released</button></div>)}
      </section>
      <section><h2 className="mb-2 font-bold">Payments</h2>
        <Table cols={["Order", "Method", "Status", "Amount", "Verified by", "Gateway ref", "Paid"]} rows={(d.payments as Json[]).map((p) => ({ key: p.id, go: () => open({ kind: "order", id: p.orderId }), cells: [p.orderId, p.method, p.status, formatInr(p.amountPaise), p.verification.replace(/_/g, " "), p.gatewayPaymentId ?? "-", day(p.paidAt)] }))} empty="No payments." />
      </section>
    </div>
  );
}

function Chain({ audit, verified }: { audit: AuditEntry[]; verified: { ok: boolean; brokenAt?: number; reason?: string } }) {
  return (
    <details className="rounded-xl border border-line bg-white p-3 text-sm"><summary className="cursor-pointer font-semibold">Audit trail ({audit.length}) {verified.ok ? <span className="text-leaf">✓ chain intact</span> : <span className="text-bad">⚠ chain broken at #{verified.brokenAt}: {verified.reason}</span>}</summary>
      <ol className="mt-2 space-y-1 text-xs">{audit.map((a) => <li key={a.id}><b>#{a.seq}</b> {day(a.createdAt)} · {a.actorRole}{a.actorName ? ` (${a.actorName})` : ""} · {a.action} <span className="text-muted">{Object.keys(a.detail).length ? JSON.stringify(a.detail).slice(0, 140) : ""}</span></li>)}</ol></details>
  );
}

function useAct(post: Api["post"], reload: () => void) {
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; t: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const act = async (b: Json, okText = "Done.") => { setBusy(true); try { await post(b); setMsg({ tone: "ok", t: okText }); reload(); return true; } catch (e) { setMsg({ tone: "bad", t: (e as Error).message }); return false; } finally { setBusy(false); } };
  return { msg, busy, act };
}
const Msg = ({ m }: { m: { tone: "ok" | "bad"; t: string } | null }) => (m ? <p role={m.tone === "bad" ? "alert" : "status"} className={`rounded-lg px-3 py-2 text-sm ${m.tone === "bad" ? "bg-bad-soft text-bad" : "bg-leaf-soft text-leaf"}`}>{m.t}</p> : null);

function OrderPanel({ id, get, post, close, openComplaint }: Api & { id: string; close: () => void; openComplaint: (id: string) => void }) {
  const { d, err, reload } = useLoad(get, `view=order&id=${id}`);
  const { msg, busy, act } = useAct(post, reload);
  const [reason, setReason] = useState("");
  const [amt, setAmt] = useState("");
  const [note, setNote] = useState("");
  if (err) return <div><button className="underline" onClick={close}>← Back</button><p role="alert" className="text-bad">{err}</p></div>;
  if (!d) return <p className="text-muted">Loading…</p>;
  const o = d.order as Order & Json;
  const s = d.settlement as Settlement | null;
  return (
    <div className="space-y-4">
      <button className="text-sm font-semibold underline" onClick={close}>← Back to list</button>
      <section className="rounded-2xl border border-line bg-white p-4 text-sm">
        <h2 className="text-lg font-bold">{o.id} <span className="text-sm font-normal text-muted">{o.items[0].title_en} × {o.items[0].quantity}</span></h2>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="text-muted">Status</dt><dd><b>{STATUS_LABEL[o.status].en}</b>{o.delayed ? " · delayed" : ""}</dd>
          <dt className="text-muted">Payment</dt><dd>{PAYMENT_LABEL[o.paymentStatus].en} · {o.paymentMethod.replace("_", " ")}</dd>
          <dt className="text-muted">Total</dt><dd>{formatInr(o.amounts.total)} (items {formatInr(o.amounts.subtotal)}, shipping {formatInr(o.amounts.shipping)}, tax {formatInr(o.amounts.tax)})</dd>
          <dt className="text-muted">Artisan / Buyer</dt><dd>{o.artisanId} / {o.buyerId}</dd>
          <dt className="text-muted">Dispatch by</dt><dd>{day(o.dispatchBy)} (accept by {day(o.acceptBy)})</dd>
          <dt className="text-muted">Address</dt><dd>{d.address ? `${d.address.fullName}, ${d.address.house}, ${d.address.street}, ${d.address.city}, ${d.address.district}, ${d.address.state} ${d.address.pin} · +${d.address.phone}` : "unavailable (sealed)"}</dd>
          {o.deliveryEvidence && <><dt className="text-muted">Delivery evidence</dt><dd>{o.deliveryEvidence.source} · {day(o.deliveryEvidence.at)} {o.deliveryEvidence.ref ?? ""}</dd></>}
          {o.items[0].productSignature && <><dt className="text-muted">Signed record</dt><dd className="break-all text-xs">{o.items[0].productSignature.slice(0, 40)}…</dd></>}
        </dl>
      </section>
      <section className="rounded-2xl border border-line bg-white p-4 text-sm"><h3 className="font-bold">Payments</h3>{(d.payments as Json[]).map((p) => <div key={p.id}>{p.method} · {p.status} · {formatInr(p.amountPaise)} · verified: {p.verification.replace(/_/g, " ")} {p.gatewayPaymentId ?? ""} {p.utr ? `UTR ${p.utr}` : ""} {p.failureReason ? `· ${p.failureReason}` : ""}</div>)}
        <h3 className="mt-2 font-bold">Refunds</h3>{(d.refunds as Refund[]).length === 0 ? <div className="text-muted">None. Refundable now: {formatInr(d.refundableAmountPaise)}</div> : (d.refunds as Refund[]).map((r) => <div key={r.id}>{r.id} · {formatInr(r.amountPaise)} · {r.status} · {r.mode} {r.reference ?? ""}</div>)}
        {s && <><h3 className="mt-2 font-bold">Settlement</h3><div>{s.status.replace(/_/g, " ")} · payable {formatInr(s.payablePaise)}{s.reference ? ` · ref ${s.reference}` : ""}</div></>}
      </section>
      {d.shipment && <section className="rounded-2xl border border-line bg-white p-4 text-sm"><h3 className="font-bold">Shipment</h3><div>{d.shipment.courierName} · {d.shipment.awb} · {d.shipment.mode === "api" ? "courier-verified" : "seller-reported"} · {d.shipment.status}{d.shipment.trackingUrl && <> · <a className="underline" href={d.shipment.trackingUrl} target="_blank" rel="noopener noreferrer">track ↗</a></>}</div>
        <ol className="mt-1 space-y-0.5 text-xs">{(d.tracking.events as Json[]).map((e) => <li key={e.id}>{day(e.at)} · {e.status}{e.location ? ` (${e.location})` : ""} <span className="text-muted">[{e.source}]</span></li>)}</ol></section>}
      <section className="rounded-2xl border border-line bg-white p-4 text-sm"><h3 className="font-bold">History</h3><ol className="mt-1 space-y-0.5 text-xs">{(d.history as OrderHistory[]).map((h) => <li key={h.id}>{day(h.createdAt)} · {h.from ?? "∅"} → <b>{h.to}</b> · {h.actorRole}{h.actorName ? ` (${h.actorName})` : ""}{h.note ? ` · ${h.note}` : ""}</li>)}</ol></section>
      {(d.complaints as Json[]).length > 0 && <section className="rounded-2xl border border-line bg-white p-4 text-sm"><h3 className="font-bold">Complaints</h3>{(d.complaints as Json[]).map((c) => <div key={c.id}><button className="underline" onClick={() => openComplaint(c.id)}>{c.id}</button> · {c.category} · {COMPLAINT_STATUS_LABEL[c.status as keyof typeof COMPLAINT_STATUS_LABEL].en}</div>)}</section>}
      <Chain audit={d.audit} verified={d.auditVerified} />
      <section className="space-y-2 rounded-2xl border border-line bg-white p-4 text-sm">
        <h3 className="font-bold">Actions</h3><Msg m={msg} />
        {o.status === "cancellation_requested" && <div className="flex gap-2"><button disabled={busy} className={`${bt} bg-clay text-white`} onClick={() => act({ action: "cancel_decision", id, approve: true })}>Approve cancellation</button><button disabled={busy} className={`${bt} border border-line`} onClick={() => act({ action: "cancel_decision", id, approve: false })}>Decline</button></div>}
        <div className="grid gap-2 sm:grid-cols-[1fr_auto]"><input className={inp} placeholder="Reason / what you checked (min 5 characters)" value={reason} onChange={(e) => setReason(e.target.value)} /><button disabled={busy || reason.length < 5} className={`${bt} border border-bad text-bad`} onClick={() => act({ action: "cancel_order", id, reason }, "Order cancelled.")}>Cancel order (refunds if paid)</button></div>
        {["shipped", "in_transit", "out_for_delivery", "delivery_failed"].includes(o.status) && <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]"><input className={inp} placeholder="Note, e.g. courier page shows delivered on 20 Dec" value={note} onChange={(e) => setNote(e.target.value)} /><button disabled={busy || note.length < 5} className={`${bt} border border-line`} onClick={() => act({ action: "courier_outcome", id, outcome: "delivered", note })}>Record delivered</button><button disabled={busy || note.length < 5} className={`${bt} border border-line`} onClick={() => act({ action: "courier_outcome", id, outcome: "lost", note })}>Record lost</button></div>}
        <div className="grid gap-2 sm:grid-cols-[8rem_1fr_auto]"><input className={inp} inputMode="decimal" placeholder="₹ (blank = all)" value={amt} onChange={(e) => setAmt(e.target.value.replace(/[^\d.]/g, ""))} /><input className={inp} placeholder="Refund reason" value={reason} onChange={(e) => setReason(e.target.value)} /><button disabled={busy || reason.length < 5} className={`${bt} bg-indigo-deep text-white`} onClick={() => act({ action: "refund", id, amountRupees: amt || undefined, reason }, "Refund started.")}>Approve refund</button></div>
      </section>
    </div>
  );
}

const RES = ["refund", "replacement", "reshipment", "delivery_confirmed", "rejected", "escalation_required"] as const;

function ComplaintPanel({ id, get, post, headers, close, openOrder }: Api & { id: string; headers: () => Record<string, string>; close: () => void; openOrder: (id: string) => void }) {
  const { d, err, reload } = useLoad(get, `view=complaint&id=${id}`);
  const { msg, busy, act } = useAct(post, reload);
  const [assignee, setAssignee] = useState("");
  const [text, setText] = useState("");
  const [rtype, setRtype] = useState<(typeof RES)[number]>("refund");
  const [ramt, setRamt] = useState("");
  const [rexp, setRexp] = useState("");
  const [final, setFinal] = useState(false);
  const [closeWhy, setCloseWhy] = useState("");
  if (err) return <div><button className="underline" onClick={close}>← Back</button><p role="alert" className="text-bad">{err}</p></div>;
  if (!d) return <p className="text-muted">Loading…</p>;
  const c = d.complaint as Json;
  const openFile = async (e: Evidence | Json) => {
    const r = await fetch(`/api/complaints/${id}/evidence/${e.id}`, { headers: headers() });
    if (!r.ok) return;
    const url = URL.createObjectURL(await r.blob());
    window.open(url, "_blank", "noopener");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  const isOpen = !["resolved", "rejected", "closed"].includes(c.status);
  return (
    <div className="space-y-4">
      <button className="text-sm font-semibold underline" onClick={close}>← Back to list</button>
      <section className="rounded-2xl border border-line bg-white p-4 text-sm">
        <h2 className="text-lg font-bold">{c.id} <span className="text-sm font-normal text-muted">{d.category.en} · {COMPLAINT_STATUS_LABEL[c.status as keyof typeof COMPLAINT_STATUS_LABEL].en}</span></h2>
        <p className="font-semibold">{c.summary}</p><p className="mt-1 whitespace-pre-wrap">{c.details}</p>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs"><dt className="text-muted">Buyer / Artisan</dt><dd>{c.buyerId} / {c.artisanId ?? "-"}</dd><dt className="text-muted">Order</dt><dd>{c.orderId ? <button className="underline" onClick={() => openOrder(c.orderId)}>{c.orderId}</button> : "-"}</dd><dt className="text-muted">Amount / wants</dt><dd>{formatInr(c.amountPaise)} / {c.desiredResolution}</dd><dt className="text-muted">Assigned</dt><dd>{c.assignedTo ?? "unassigned"}</dd><dt className="text-muted">Incident</dt><dd>{c.incidentDate}</dd>{Object.entries(c.answers as Json).map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{d.category.questions.find((q: Json) => q.id === k)?.en ?? k}</dt><dd>{String(v)}</dd></div>)}{c.transactionRef && <><dt className="text-muted">Transaction ref</dt><dd>{c.transactionRef}</dd></>}{c.referral && <><dt className="text-muted">Referral</dt><dd>{c.referral.replace("_", " ")}</dd></>}</dl>
      </section>
      <section className="rounded-2xl border border-line bg-white p-4 text-sm"><h3 className="font-bold">Automatic investigation <span className="text-xs font-normal text-muted">{day(c.autoReview.at)}</span></h3><ul className="list-disc pl-5">{c.autoReview.findings.map((f: Json) => <li key={f.code}>{f.en}</li>)}</ul>{d.shipment && <p className="mt-1 text-xs text-muted">{d.shipment.courierName} {d.shipment.awb} · {d.shipment.mode === "api" ? "courier-verified" : "seller-reported"}</p>}</section>
      <section className="rounded-2xl border border-line bg-white p-4 text-sm"><h3 className="font-bold">Evidence ({d.evidence.length})</h3>
        {(d.evidence as Evidence[]).map((e) => <div key={e.id} className="flex items-center justify-between gap-2 border-t border-line py-1"><span className="min-w-0 truncate">{e.kind.replace(/_/g, " ")} · {e.uploadedByRole} · {e.fileName} · {Math.round(e.size / 1024)} KB · <span className="text-xs text-muted">{e.scan === "not_scanned" ? "not virus-scanned" : e.scan} · sha256 {e.sha256.slice(0, 10)}…</span></span><button className="font-semibold underline" onClick={() => openFile(e)}>Open</button></div>)}</section>
      <section className="rounded-2xl border border-line bg-white p-4 text-sm"><h3 className="font-bold">Conversation</h3><ol className="mt-1 space-y-1">{(d.messages as ComplaintMessage[]).map((m) => <li key={m.id} className={`rounded-lg p-2 ${m.visibility === "internal" ? "bg-warn-soft" : m.kind === "status" ? "bg-sand text-muted" : "bg-cream"}`}><span className="text-xs font-semibold">{m.visibility === "internal" ? "INTERNAL NOTE · " : ""}{m.authorRole}{m.authorName ? ` (${m.authorName})` : ""} · {day(m.createdAt)}</span><br />{m.body}</li>)}</ol></section>
      {(d.resolutions as Resolution[]).length > 0 && <section className="rounded-2xl border border-line bg-white p-4 text-sm"><h3 className="font-bold">Resolutions</h3>{(d.resolutions as Resolution[]).map((r) => <div key={r.id}>{r.type.replace(/_/g, " ")}{r.refundAmountPaise ? ` ${formatInr(r.refundAmountPaise)}` : ""} · {r.status} · by {r.proposedBy}<div className="text-xs text-muted">{r.explanation}</div></div>)}</section>}
      <Chain audit={d.audit} verified={d.auditVerified} />
      <section className="space-y-3 rounded-2xl border border-line bg-white p-4 text-sm"><h3 className="font-bold">Actions</h3><Msg m={msg} />
        <div className="flex gap-2"><input className={inp} placeholder="Assign to officer" value={assignee} onChange={(e) => setAssignee(e.target.value)} /><button disabled={busy || !assignee} className={`${bt} border border-line`} onClick={() => act({ action: "assign", id, to: assignee })}>Assign</button></div>
        <textarea className={`${inp} min-h-20`} placeholder="Write a note or a message…" value={text} onChange={(e) => setText(e.target.value)} />
        <div className="flex flex-wrap gap-2">
          <button disabled={busy || text.length < 2} className={`${bt} border border-line`} onClick={async () => (await act({ action: "note", id, body: text }, "Internal note saved.")) && setText("")}>Save internal note</button>
          <button disabled={busy || text.length < 2} className={`${bt} border border-line`} onClick={async () => (await act({ action: "message", id, body: text }, "Message sent to the parties.")) && setText("")}>Message parties</button>
          <button disabled={busy || text.length < 5 || !isOpen} className={`${bt} border border-line`} onClick={() => act({ action: "request", id, kind: "buyer_evidence", message: text }, "Requested from buyer.")}>Ask buyer for evidence</button>
          <button disabled={busy || text.length < 5 || !isOpen} className={`${bt} border border-line`} onClick={() => act({ action: "request", id, kind: "artisan_clarification", message: text }, "Requested from artisan.")}>Ask artisan to clarify</button>
          <button disabled={busy || !isOpen} className={`${bt} border border-line`} onClick={() => act({ action: "request", id, kind: "escalate", message: text }, "Escalated.")}>Escalate</button>
        </div>
        {isOpen && <div className="space-y-2 rounded-xl bg-cream p-3"><h4 className="font-semibold">Decide</h4>
          <div className="grid gap-2 sm:grid-cols-[12rem_8rem]"><select className={inp} value={rtype} onChange={(e) => setRtype(e.target.value as typeof rtype)}>{RES.map((r) => <option key={r} value={r}>{r.replace(/_/g, " ")}</option>)}</select>{rtype === "refund" && <input className={inp} inputMode="decimal" placeholder="₹ (blank = all)" value={ramt} onChange={(e) => setRamt(e.target.value.replace(/[^\d.]/g, ""))} />}</div>
          <textarea className={`${inp} min-h-20`} placeholder="Explanation both parties will read (min 15 characters). Base it on the evidence, not assumptions." value={rexp} onChange={(e) => setRexp(e.target.value)} />
          <label className="flex items-center gap-2"><input type="checkbox" checked={final} onChange={(e) => setFinal(e.target.checked)} />Final decision now (otherwise it is proposed and the buyer can accept or decline)</label>
          <button disabled={busy || rexp.length < 15} className={`${bt} bg-clay text-white`} onClick={() => act({ action: "propose_resolution", id, type: rtype, refundRupees: ramt || undefined, explanation: rexp, final }, final ? "Decision recorded and carried out." : "Resolution proposed.")}>{final ? "Record decision" : "Propose resolution"}</button>
        </div>}
        <div className="flex gap-2"><input className={inp} placeholder="Reason for closing (min 5 characters)" value={closeWhy} onChange={(e) => setCloseWhy(e.target.value)} /><button disabled={busy || closeWhy.length < 5 || c.status === "closed"} className={`${bt} border border-line`} onClick={() => act({ action: "close", id, reason: closeWhy }, "Closed.")}>Close</button></div>
        <p className="text-xs text-muted">Complaints, payments and refunds cannot be deleted. Every action above is written to the audit trail.</p>
      </section>
    </div>
  );
}
