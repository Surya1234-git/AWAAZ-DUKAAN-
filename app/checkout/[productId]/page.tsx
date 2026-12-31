"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Alert, BuyerGate, Money, Skeleton, btnPrimary, card, input, useL, useLabel } from "@/components/commerce/kit";
import { api, newKey } from "@/lib/commerce/client";

type Quote = {
  product: { id: string; title_hi: string; title_en: string; unitPricePaise: number };
  artisan: { id: string; name: string; district: string; verified: boolean };
  quantity: number; maxQuantity: number; stock: number | null;
  amounts: { subtotal: number; shipping: number; tax: number; discount: number; total: number };
  methods: { method: "razorpay" | "upi_direct" | "cod"; label: { en: string; hi: string }; note: { en: string; hi: string }; protected: boolean }[];
  policy: { en: string; hi: string }[];
  states: string[];
};
const EMPTY = { fullName: "", phone: "", house: "", street: "", city: "", district: "", state: "", pin: "", instructions: "" };
type Addr = typeof EMPTY;

export default function CheckoutPage() {
  const { productId } = useParams<{ productId: string }>();
  return (
    <div className="space-y-4">
      <BuyerGate why={undefined}>{(b) => <Checkout productId={productId} buyerName={b.name} buyerPhone={b.phone} />}</BuyerGate>
    </div>
  );
}

function Checkout({ productId, buyerName, buyerPhone }: { productId: string; buyerName: string; buyerPhone: string }) {
  const L = useL();
  const lb = useLabel();
  const router = useRouter();
  const key = useRef(newKey());
  const [qty, setQty] = useState(1);
  const [q, setQ] = useState<Quote | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [addr, setAddr] = useState<Addr>({ ...EMPTY, fullName: buyerName, phone: buyerPhone.replace(/^91/, "") });
  const [bad, setBad] = useState<Record<string, boolean>>({});
  const [method, setMethod] = useState("");
  const [agree, setAgree] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("awaaz.addr") || "null");
      if (saved) setAddr((a) => ({ ...a, ...saved }));
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    let live = true;
    fetch(`/api/checkout/quote?productId=${encodeURIComponent(productId)}&qty=${qty}`)
      .then(async (r) => ({ ok: r.ok, j: await r.json().catch(() => ({})) }))
      .then(({ ok, j }) => {
        if (!live) return;
        if (!ok) return setLoadErr(j.error === "product_unavailable" ? "unavailable" : "error");
        setQ(j);
        setMethod((m) => (j.methods.some((x: { method: string }) => x.method === m) ? m : j.methods[0]?.method ?? ""));
      })
      .catch(() => live && setLoadErr("error"));
    return () => { live = false; };
  }, [productId, qty]);

  const set = (k: keyof Addr) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setAddr((a) => ({ ...a, [k]: e.target.value }));
    setBad((b) => ({ ...b, [k]: false }));
  };

  function validate(): boolean {
    const b: Record<string, boolean> = {
      fullName: addr.fullName.trim().length < 2,
      phone: !/^[6-9]\d{9}$/.test(addr.phone.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "")),
      house: !addr.house.trim(), street: !addr.street.trim(), city: addr.city.trim().length < 2, district: addr.district.trim().length < 2,
      state: !addr.state, pin: !/^[1-9]\d{5}$/.test(addr.pin.trim()),
    };
    setBad(b);
    return !Object.values(b).some(Boolean);
  }

  async function pay() {
    setErr("");
    if (!validate()) return setErr(L("लाल निशान वाले खाने सही कीजिए", "Please fix the fields marked in red"));
    if (!method) return setErr(L("भुगतान का तरीक़ा चुनिए", "Choose how to pay"));
    if (!agree) return setErr(L("आगे बढ़ने से पहले शर्तें पढ़कर टिक कीजिए", "Please read the order terms and tick the box to continue"));
    setBusy(true);
    try { localStorage.setItem("awaaz.addr", JSON.stringify({ ...addr, instructions: "" })); } catch { /* ignore */ }
    const r = await api<{ orderId: string; action: { type: string; url?: string; reason?: string } }>("/api/orders", { method: "POST", body: { productId, quantity: qty, address: addr, paymentMethod: method, idempotencyKey: key.current } });
    setBusy(false);
    if (!r.ok) {
      const e = r.data.error;
      if (e === "invalid_address") {
        const fields = (r.data.message ?? "").replace("Check: ", "").split(", ");
        setBad(Object.fromEntries(fields.map((f) => [f, true])));
        return setErr(L("पते में कुछ सही नहीं है", "Something in the address needs fixing"));
      }
      return setErr(e === "out_of_stock" ? r.data.message ?? "" : e === "rate_limited" ? L("बहुत ज़्यादा कोशिशें, थोड़ी देर रुकिए", "Too many tries, please wait a bit") : r.data.message ?? L("ऑर्डर नहीं बन सका, फिर कोशिश कीजिए", "Could not place the order, please try again"));
    }
    key.current = newKey();
    const a = r.data.action;
    if (a.type === "redirect" && a.url) {
      window.location.href = a.url; // Razorpay's hosted payment page
      return;
    }
    router.push(`/my-orders/${r.data.orderId}${a.type === "upi_direct" ? "?pay=upi" : a.type === "unavailable" ? "?pay=retry" : ""}`);
  }

  if (loadErr) return <Alert tone="bad">{loadErr === "unavailable" ? L("यह उत्पाद अब उपलब्ध नहीं है।", "This product is no longer available.") : L("लोड नहीं हो सका। इंटरनेट जाँचिए और फिर खोलिए।", "Could not load. Check your connection and reload.")} <Link href="/browse" className="underline">{L("दूसरे उत्पाद देखिए", "Browse other products")}</Link></Alert>;
  if (!q) return <Skeleton rows={3} />;

  const field = (k: keyof Addr, label: string, extra: Record<string, string> = {}) => (
    <div>
      <label className="block text-sm font-semibold">
        {label}
        <input className={`${input} mt-1 font-normal ${bad[k] ? "border-bad bg-bad-soft" : ""}`} value={addr[k]} onChange={set(k)} aria-invalid={bad[k] || undefined} aria-describedby={bad[k] ? `err-${k}` : undefined} {...extra} />
      </label>
      {bad[k] && <span id={`err-${k}`} className="text-xs text-bad">{L("यह सही नहीं है", "Please check this")}</span>}
    </div>
  );

  return (
    <div className="space-y-5 pb-28 sm:pb-6">
      <h1 className="text-2xl font-bold">{L("चेकआउट", "Checkout")}</h1>

      <section className={`${card} flex gap-3`} aria-label={L("उत्पाद", "Product")}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/api/image/${q.product.id}?w=240`} alt="" className="h-24 w-24 shrink-0 rounded-xl object-cover" />
        <div className="min-w-0 flex-1">
          <div className="font-semibold leading-snug">{L(q.product.title_hi, q.product.title_en)}</div>
          <div className="text-sm text-muted">{q.artisan.name} · {q.artisan.district}{q.artisan.verified ? " ✓" : ""}</div>
          <div className="font-bold text-clay"><Money paise={q.product.unitPricePaise} /></div>
          <div className="mt-2 flex items-center gap-2">
            <button type="button" aria-label="−" className="h-10 w-10 rounded-full border border-line text-lg" onClick={() => setQty(Math.max(1, qty - 1))} disabled={qty <= 1}>−</button>
            <span className="w-8 text-center font-semibold" aria-live="polite">{qty}</span>
            <button type="button" aria-label="+" className="h-10 w-10 rounded-full border border-line text-lg" onClick={() => setQty(Math.min(q.maxQuantity, qty + 1))} disabled={qty >= q.maxQuantity}>+</button>
            <span className="text-xs text-muted">{q.stock !== null ? L(`स्टॉक: ${q.stock}`, `In stock: ${q.stock}`) : L("ऑर्डर पर बनता है", "Made to order")}</span>
          </div>
        </div>
      </section>

      <section className={`${card} space-y-3`}>
        <h2 className="text-lg font-bold">{L("डिलीवरी का पता", "Delivery address")}</h2>
        {field("fullName", L("पूरा नाम", "Full name"), { autoComplete: "name" })}
        {field("phone", L("मोबाइल नंबर", "Mobile number"), { inputMode: "numeric", autoComplete: "tel" })}
        <div className="grid gap-3 sm:grid-cols-2">
          {field("house", L("मकान नंबर", "House number"), { autoComplete: "address-line1" })}
          {field("street", L("गली / सड़क", "Street"), { autoComplete: "address-line2" })}
          {field("city", L("गाँव / शहर", "Village / town / city"), { autoComplete: "address-level2" })}
          {field("district", L("ज़िला", "District"))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-semibold">
            {L("राज्य", "State")}
            <select className={`${input} mt-1 font-normal ${bad.state ? "border-bad bg-bad-soft" : ""}`} value={addr.state} onChange={set("state")}>
              <option value="">{L("चुनिए", "Select")}</option>
              {q.states.map((s) => <option key={s}>{s}</option>)}
            </select>
          </label>
          {field("pin", L("पिन कोड", "PIN code"), { inputMode: "numeric", maxLength: "6", autoComplete: "postal-code" })}
        </div>
        {field("instructions", L("डिलीवरी निर्देश (ज़रूरी नहीं)", "Delivery instructions (optional)"), { maxLength: "200" })}
        <p className="text-xs text-muted">{L("आपका पता सिर्फ़ ऑर्डर के लिए है। कारीगर को पूरा पता तभी दिखता है जब वह ऑर्डर स्वीकार कर ले।", "Your address is used only for this order. The artisan sees the full address only after accepting the order.")}</p>
      </section>

      <section className={`${card} space-y-3`}>
        <h2 className="text-lg font-bold">{L("भुगतान", "Payment")}</h2>
        {q.methods.length === 0 ? (
          <Alert tone="warn">{L("इस उत्पाद के लिए अभी ऑनलाइन भुगतान उपलब्ध नहीं है। कारीगर से WhatsApp पर बात कीजिए।", "Payment is not available for this product right now. You can ask the artisan on WhatsApp.")} <Link href={`/shop/${q.product.id}`} className="underline">{L("उत्पाद पेज", "Product page")}</Link></Alert>
        ) : (
          <div role="radiogroup" className="space-y-2">
            {q.methods.map((m) => (
              <label key={m.method} className={`flex cursor-pointer gap-3 rounded-xl border p-3 ${method === m.method ? "border-clay bg-cream" : "border-line"}`}>
                <input type="radio" name="pm" className="mt-1 h-5 w-5 accent-clay" checked={method === m.method} onChange={() => setMethod(m.method)} />
                <span>
                  <span className="block font-semibold">{lb(m.label)}</span>
                  <span className="block text-sm text-muted">{lb(m.note)}</span>
                  {!m.protected && <span className="mt-1 inline-block rounded-full bg-warn-soft px-2 py-0.5 text-xs font-semibold text-warn">{L("पैसा सीधे कारीगर को · हम वापस नहीं कर सकते", "Paid straight to the artisan · we cannot refund it ourselves")}</span>}
                </span>
              </label>
            ))}
          </div>
        )}
      </section>

      <section className={`${card} space-y-2`}>
        <h2 className="text-lg font-bold">{L("आपकी सुरक्षा: नियम", "Your protection: the rules")}</h2>
        <ul className="list-disc space-y-1 pl-5 text-sm">{q.policy.map((p, i) => <li key={i}>{lb(p)}</li>)}</ul>
        <label className="flex items-start gap-2 pt-2 text-sm font-semibold">
          <input type="checkbox" className="mt-0.5 h-5 w-5 accent-clay" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          {L("मैंने ऊपर के नियम पढ़ लिए हैं", "I have read the rules above")}
        </label>
        <Link href="/buyer-protection" className="text-sm font-semibold text-indigo-deep underline" target="_blank">{L("ख़रीदार सुरक्षा केंद्र", "Buyer Protection Centre")}</Link>
      </section>

      <section className={`${card} space-y-1`} aria-label={L("ऑर्डर सारांश", "Order summary")}>
        <h2 className="text-lg font-bold">{L("ऑर्डर सारांश", "Order summary")}</h2>
        <Row l={L("उत्पाद", "Items")} p={q.amounts.subtotal} />
        <Row l={L("शिपिंग", "Shipping")} p={q.amounts.shipping} free={L("मुफ़्त", "Free")} />
        {q.amounts.tax > 0 && <Row l={L("कर", "Tax")} p={q.amounts.tax} />}
        {q.amounts.discount > 0 && <Row l={L("छूट", "Discount")} p={-q.amounts.discount} />}
        <div className="flex justify-between border-t border-line pt-2 text-lg font-bold"><span>{L("कुल देय", "Total payable")}</span><Money paise={q.amounts.total} className="text-clay" /></div>
      </section>

      {err && <Alert>{err}</Alert>}
      <div className="fixed inset-x-0 bottom-14 z-10 border-t border-line bg-cream/95 p-3 backdrop-blur sm:static sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
        <div className="mx-auto max-w-3xl">
          <button onClick={pay} disabled={busy || q.methods.length === 0} className={`${btnPrimary} w-full py-3 text-base`}>
            {busy ? L("कृपया रुकिए…", "Please wait…") : L(`ऑर्डर करें और भुगतान करें · ₹${(q.amounts.total / 100).toLocaleString("en-IN")}`, `Place order and pay · ₹${(q.amounts.total / 100).toLocaleString("en-IN")}`)}
          </button>
        </div>
      </div>
    </div>
  );
}

function Row({ l, p, free }: { l: string; p: number; free?: string }) {
  return <div className="flex justify-between text-sm"><span className="text-muted">{l}</span>{p === 0 && free ? <span className="font-semibold text-leaf">{free}</span> : <Money paise={p} />}</div>;
}
