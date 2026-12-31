"use client";
import { useEffect, useState } from "react";
import ArtisanGate from "@/components/commerce/ArtisanGate";
import { Alert, Back, Empty, Money, Pill, Skeleton, card, day, useL } from "@/components/commerce/kit";
import { api } from "@/lib/commerce/client";

type Row = { orderId: string; title: string; mode: string; status: string; grossPaise: number; platformFeePaise: number; refundedPaise: number; payablePaise: number; reference?: string; createdAt: string };

export default function Earnings() {
  const L = useL();
  return (
    <div className="space-y-4">
      <Back href="/dashboard/orders" label={L("ऑर्डर", "Orders")} />
      <h1 className="text-2xl font-bold">{L("कमाई और हिसाब", "Earnings and settlements")}</h1>
      <ArtisanGate>{() => <Inner />}</ArtisanGate>
    </div>
  );
}

function Inner() {
  const L = useL();
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => { api<{ settlements: Row[] }>("/api/artisan/settlements", { who: "artisan" }).then((r) => setRows(r.ok ? r.data.settlements : [])); }, []);
  if (!rows) return <Skeleton />;
  const label: Record<string, [string, "ok" | "warn" | "info" | "neutral" | "bad"]> = {
    pending_delivery: [L("डिलीवरी का इंतज़ार", "Waiting for delivery"), "info"], eligible: [L("निपटान के लिए पात्र", "Eligible for settlement"), "ok"], on_hold_dispute: [L("शिकायत के कारण रुका", "On hold (complaint)"), "warn"],
    released: [L("निपटाया गया", "Released"), "ok"], reversed: [L("वापस हुआ", "Refunded to buyer"), "neutral"], direct_to_artisan: [L("सीधे आपको मिला", "Paid directly to you"), "ok"],
  };
  const eligible = rows.filter((r) => r.status === "eligible").reduce((n, r) => n + r.payablePaise, 0);
  return (
    <div className="space-y-4">
      <Alert tone="info">{L("यह हिसाब का रिकॉर्ड है। सीधे UPI भुगतान आपके खाते में सीधे आते हैं। आवाज़ दुकान ग्राहकों का पैसा तब तक अपने पास नहीं रखती जब तक कोई मान्य निपटान सेवा जुड़ी न हो।", "This is a record of what is owed. Direct UPI payments go straight to you. Awaaz Dukaan does not hold customers' money unless an approved settlement service is connected.")}</Alert>
      {eligible > 0 && <div className={`${card} text-center`}><div className="text-sm text-muted">{L("निपटान के लिए पात्र", "Eligible for settlement")}</div><Money paise={eligible} className="text-3xl font-bold text-clay" /></div>}
      {rows.length === 0 ? <Empty icon="₹" title={L("अभी कोई हिसाब नहीं", "Nothing to show yet")} /> : <ul className="space-y-2">{rows.map((r) => (
        <li key={r.orderId} className={`${card} space-y-1 !p-3 text-sm`}>
          <div className="flex items-center justify-between gap-2"><span className="min-w-0 truncate font-semibold">{r.title}</span><Pill tone={label[r.status]?.[1] ?? "neutral"}>{label[r.status]?.[0] ?? r.status}</Pill></div>
          <div className="text-xs text-muted">{r.orderId} · {day(r.createdAt)}</div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs"><span className="text-muted">{L("कुल", "Gross")}</span><Money paise={r.grossPaise} /><span className="text-muted">{L("प्लेटफ़ॉर्म शुल्क", "Platform fee")}</span><Money paise={r.platformFeePaise} /><span className="text-muted">{L("वापसी", "Refunded")}</span><Money paise={r.refundedPaise} /><span className="font-semibold">{L("आपका हिस्सा", "Your share")}</span><Money paise={r.payablePaise} className="font-bold" /></div>
          {r.reference && <div className="text-xs text-muted">{L("रेफ़रेंस", "Reference")}: {r.reference}</div>}
        </li>))}</ul>}
    </div>
  );
}
