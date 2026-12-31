"use client";
import { useEffect, useState } from "react";
import ArtisanGate from "@/components/commerce/ArtisanGate";
import { Alert, Back, Skeleton, btnPrimary, card, input, useL } from "@/components/commerce/kit";
import { api } from "@/lib/commerce/client";
import { INDIAN_STATES } from "@/lib/commerce/address";

type S = { pickup: Record<string, string> | null; defaultDispatchDays: number; maxDispatchDays: number; products: { id: string; title_hi: string; title_en: string; stock: number | null }[] };
const EMPTY = { fullName: "", phone: "", house: "", street: "", city: "", district: "", state: "", pin: "" };

export default function OrderSettings() {
  const L = useL();
  return (
    <div className="space-y-4">
      <Back href="/dashboard/orders" label={L("ऑर्डर", "Orders")} />
      <h1 className="text-2xl font-bold">{L("ऑर्डर सेटिंग", "Order settings")}</h1>
      <ArtisanGate>{() => <Form />}</ArtisanGate>
    </div>
  );
}

function Form() {
  const L = useL();
  const [s, setS] = useState<S | null>(null);
  const [addr, setAddr] = useState<Record<string, string>>(EMPTY);
  const [days, setDays] = useState(5);
  const [stock, setStock] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ t: "ok" | "bad"; m: string } | null>(null);
  useEffect(() => { api<S>("/api/artisan/settings", { who: "artisan" }).then((r) => { if (r.ok) { setS(r.data); setAddr({ ...EMPTY, ...(r.data.pickup ?? {}) }); setDays(r.data.defaultDispatchDays); setStock(Object.fromEntries(r.data.products.map((p) => [p.id, p.stock === null ? "" : String(p.stock)]))); } }); }, []);
  if (!s) return <Skeleton />;
  const f = (k: string, label: string, extra: Record<string, string> = {}) => <label className="block text-sm font-semibold">{label}<input className={`${input} mt-1 font-normal`} value={addr[k] ?? ""} onChange={(e) => setAddr({ ...addr, [k]: e.target.value })} {...extra} /></label>;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const r = await api("/api/artisan/settings", { method: "PUT", body: { pickup: addr, defaultDispatchDays: days }, who: "artisan" });
    setMsg(r.ok ? { t: "ok", m: L("सेव हो गया", "Saved") } : { t: "bad", m: r.data.error === "invalid_address" ? L(`पते में सुधार कीजिए: ${r.data.message?.replace("Check: ", "")}`, `Please fix: ${r.data.message?.replace("Check: ", "")}`) : r.data.message ?? r.data.error ?? "error" });
  }
  async function saveStock(id: string) {
    const v = stock[id]?.trim();
    const r = await api("/api/artisan/settings", { method: "PUT", body: { productId: id, stock: v === "" ? null : Number(v) }, who: "artisan" });
    setMsg(r.ok ? { t: "ok", m: L("स्टॉक सेव हुआ", "Stock saved") } : { t: "bad", m: r.data.error ?? "error" });
  }
  return (
    <div className="space-y-4">
      {msg && <Alert tone={msg.t}>{msg.m}</Alert>}
      <form onSubmit={save} className={`${card} space-y-3`}>
        <h2 className="text-lg font-bold">{L("पिकअप पता", "Pickup address")}</h2>
        <p className="text-xs text-muted">{L("कूरियर यहीं से पार्सल उठाएगा। यह पता ख़रीदार को नहीं दिखता।", "The courier collects from here. Buyers never see this address.")}</p>
        {f("fullName", L("संपर्क का नाम", "Contact name"))}{f("phone", L("मोबाइल", "Mobile"), { inputMode: "numeric" })}
        <div className="grid gap-3 sm:grid-cols-2">{f("house", L("मकान नंबर", "House number"))}{f("street", L("गली / सड़क", "Street"))}{f("city", L("गाँव / शहर", "Village / town / city"))}{f("district", L("ज़िला", "District"))}</div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-semibold">{L("राज्य", "State")}<select className={`${input} mt-1 font-normal`} value={addr.state ?? ""} onChange={(e) => setAddr({ ...addr, state: e.target.value })}><option value="">{L("चुनिए", "Select")}</option>{INDIAN_STATES.map((x) => <option key={x}>{x}</option>)}</select></label>
          {f("pin", L("पिन कोड", "PIN code"), { inputMode: "numeric", maxLength: "6" })}
        </div>
        <label className="block text-sm font-semibold">{L("आम तौर पर कितने दिन में भेजते हैं?", "How many days do you usually need to dispatch?")}
          <input type="number" min={1} max={s.maxDispatchDays} className={`${input} mt-1 font-normal`} value={days} onChange={(e) => setDays(Number(e.target.value))} />
          <span className="text-xs font-normal text-muted">{L(`ऑर्डर स्वीकार करते समय यह तारीख़ पहले से भरी मिलेगी (अधिकतम ${s.maxDispatchDays} दिन)।`, `Pre-fills the dispatch date when you accept an order (up to ${s.maxDispatchDays} days).`)}</span></label>
        <button className={`${btnPrimary} w-full`}>{L("सेव कीजिए", "Save")}</button>
      </form>
      <section className={`${card} space-y-3`}>
        <h2 className="text-lg font-bold">{L("स्टॉक", "Stock")}</h2>
        <p className="text-xs text-muted">{L("खाली छोड़ेंगे तो उत्पाद “ऑर्डर पर बनता है” माना जाएगा। संख्या डालेंगे तो उससे ज़्यादा ऑर्डर नहीं लिए जाएँगे और ऑर्डर स्वीकार करने पर स्टॉक घटेगा।", "Leave empty for made-to-order. Set a number to stop orders above it; stock goes down when you accept an order.")}</p>
        {s.products.length === 0 && <p className="text-sm text-muted">{L("अभी कोई प्रकाशित उत्पाद नहीं।", "No published products yet.")}</p>}
        {s.products.map((p) => <div key={p.id} className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate text-sm font-semibold">{L(p.title_hi, p.title_en)}</span><input aria-label={L("स्टॉक", "Stock")} className={`${input} !w-24 !py-2`} inputMode="numeric" placeholder={L("ऑर्डर पर", "Made to order")} value={stock[p.id] ?? ""} onChange={(e) => setStock({ ...stock, [p.id]: e.target.value.replace(/\D/g, "") })} /><button className="min-h-11 rounded-full border border-line px-4 text-sm font-semibold" onClick={() => saveStock(p.id)}>{L("सेव", "Save")}</button></div>)}
      </section>
    </div>
  );
}
