"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import GovHelp from "@/components/commerce/GovHelp";
import { ComplaintPill, Skeleton, btnGhost, btnPrimary, card, day, useL } from "@/components/commerce/kit";
import { CATEGORIES } from "@/lib/commerce/complaintConfig";
import type { ComplaintCategory, ComplaintStatus } from "@/lib/commerce/types";
import { api, getBuyer } from "@/lib/commerce/client";

const ICON: Record<ComplaintCategory, string> = { not_delivered: "📭", not_dispatched: "⏳", wrong_product: "🔄", damaged_product: "💔", not_as_described: "🔍", payment_not_confirmed: "💳", refund_not_received: "↩️", seller_unresponsive: "🔇", suspected_fraud: "🚨", other: "💬" };

export default function BuyerProtection() {
  const L = useL();
  const [mine, setMine] = useState<{ id: string; summary: string; status: ComplaintStatus; createdAt: string }[] | null>(null);
  const [has, setHas] = useState(false);
  useEffect(() => {
    const b = getBuyer();
    setHas(Boolean(b));
    if (!b) return setMine([]);
    api<{ complaints: { id: string; summary: string; status: ComplaintStatus; createdAt: string }[] }>("/api/complaints").then((r) => setMine(r.ok ? r.data.complaints : []));
  }, []);
  return (
    <div className="space-y-6">
      <section className="rounded-3xl bg-sand p-6">
        <p className="text-sm font-bold uppercase tracking-wide text-clay">{L("ख़रीदार सुरक्षा केंद्र", "Buyer Protection Centre")}</p>
        <h1 className="mt-1 text-2xl font-bold leading-tight sm:text-3xl">{L("आपका ऑर्डर। आपका पैसा। आपके अधिकार।", "Your order. Your money. Your rights.")}</h1>
        {L(<p className="mt-1 text-sm font-semibold text-clay">Your order. Your money. Your rights.</p>, null)}
        <p className="mt-2 text-muted">{L("डिलीवरी, भुगतान, धोखाधड़ी के शक या किसी भी बाज़ार-विवाद में आवाज़ दुकान आपकी मदद करती है: सरल शिकायत, कारीगर को जवाब का मौक़ा, हमारी जाँच, और ज़रूरत पर सही सरकारी रास्ता।", "Awaaz Dukaan helps you report delivery problems, payment issues, suspected fraud and other marketplace disputes: a simple complaint, a fair chance for the artisan to reply, our review, and the right official channel if you need it.")}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link href="/buyer-protection/new" className={btnPrimary}>{L("शिकायत दर्ज कीजिए", "Raise a complaint")}</Link>
          <Link href="/my-orders" className={btnGhost}>{L("मेरे ऑर्डर", "My orders")}</Link>
        </div>
      </section>

      <section aria-labelledby="how" className={card}>
        <h2 id="how" className="text-lg font-bold">{L("यह कैसे काम करता है", "How it works")}</h2>
        <ol className="mt-2 space-y-2 text-sm">
          {[[L("आप शिकायत करते हैं", "You raise a complaint"), L("श्रेणी चुनिए, बताइए क्या हुआ, फ़ोटो/रसीद जोड़िए।", "Choose a category, tell us what happened, add photos or receipts.")], [L("कारीगर जवाब देता है", "The artisan replies"), L("उन्हें अपनी बात और सबूत रखने का मौक़ा मिलता है।", "They get a chance to give their side and proof.")], [L("हमारी टीम दोनों पक्ष देखती है", "Our team reviews both sides"), L("किसी को पहले से दोषी नहीं माना जाता।", "Nobody is assumed guilty in advance.")], [L("फ़ैसला और वापसी", "Decision and refund"), L("कारण सहित निर्णय, और पात्र होने पर वापसी या बदलाव।", "A decision with reasons, and a refund or replacement where eligible. You can appeal.")]].map(([t, b], i) => (
            <li key={i} className="flex gap-3"><span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-clay font-bold text-white">{i + 1}</span><span><b>{t}</b><br /><span className="text-muted">{b}</span></span></li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="cats">
        <h2 id="cats" className="mb-2 text-lg font-bold">{L("क्या समस्या है?", "What went wrong?")}</h2>
        <ul className="grid gap-2 sm:grid-cols-2">
          {(Object.keys(CATEGORIES) as ComplaintCategory[]).map((c) => (
            <li key={c}><Link href={`/buyer-protection/new?category=${c}`} className={`${card} flex h-full items-start gap-3 !p-3 hover:bg-cream`}><span className="text-2xl" aria-hidden>{ICON[c]}</span><span><span className="block font-semibold leading-snug">{L(CATEGORIES[c].hi, CATEGORIES[c].en)}</span><span className="block text-xs text-muted">{CATEGORIES[c].blurb.en}</span></span></Link></li>
          ))}
        </ul>
      </section>

      <section id="mine" aria-labelledby="mine-h" className="space-y-2">
        <h2 id="mine-h" className="text-lg font-bold">{L("मेरी शिकायतें", "My complaints")}</h2>
        {!mine ? <Skeleton rows={1} /> : mine.length === 0 ? <p className="text-sm text-muted">{has ? L("अभी कोई शिकायत नहीं।", "No complaints yet.") : L("शिकायत दर्ज करने पर यहाँ दिखेगी।", "Complaints you raise will show here.")}</p> : mine.map((c) => (
          <Link key={c.id} href={`/complaints/${c.id}`} className={`${card} flex items-center justify-between gap-2 !p-3`}><span className="min-w-0"><b>{c.id}</b><span className="block truncate text-sm text-muted">{c.summary} · {day(c.createdAt)}</span></span><ComplaintPill status={c.status} /></Link>
        ))}
      </section>

      <section aria-labelledby="gov">
        <h2 id="gov" className="mb-2 text-lg font-bold">{L("आगे का सरकारी रास्ता", "Official help beyond us")}</h2>
        <GovHelp />
      </section>
    </div>
  );
}
