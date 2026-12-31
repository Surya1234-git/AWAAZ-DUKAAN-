"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Alert, Back, BuyerGate, Money, Pill, Skeleton, card, day, useL } from "@/components/commerce/kit";
import { api } from "@/lib/commerce/client";
import type { Refund } from "@/lib/commerce/types";

export default function RefundPage() {
  const L = useL();
  const { orderId } = useParams<{ orderId: string }>();
  return (
    <div className="space-y-4">
      <Back href={`/my-orders/${orderId}`} label={L("ऑर्डर पर वापस", "Back to the order")} />
      <h1 className="text-2xl font-bold">{L("वापसी की स्थिति", "Refund status")}</h1>
      <BuyerGate>{() => <Inner id={orderId} />}</BuyerGate>
    </div>
  );
}

function Inner({ id }: { id: string }) {
  const L = useL();
  const [refunds, setRefunds] = useState<Refund[] | null>(null);
  const [bad, setBad] = useState(false);
  useEffect(() => { api<{ refunds: Refund[] }>(`/api/orders/${id}`).then((r) => (r.ok ? setRefunds(r.data.refunds) : setBad(true))); }, [id]);
  if (bad) return <Alert>{L("ऑर्डर नहीं मिला।", "Order not found.")}</Alert>;
  if (!refunds) return <Skeleton />;
  if (!refunds.length) return <Alert tone="info">{L("इस ऑर्डर पर कोई वापसी शुरू नहीं हुई है।", "No refund has been started for this order.")}</Alert>;
  const label = { requested: L("शुरू हुई", "Requested"), processing: L("जारी", "Processing"), successful: L("पूरी हुई", "Completed"), failed: L("दिक़्क़त", "Problem") };
  return (
    <div className="space-y-3">
      {refunds.map((r) => (
        <div key={r.id} className={`${card} space-y-2`}>
          <div className="flex items-center justify-between"><Money paise={r.amountPaise} className="text-2xl font-bold text-clay" /><Pill tone={r.status === "successful" ? "ok" : r.status === "failed" ? "bad" : "warn"}>{label[r.status]}</Pill></div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted">{L("कारण", "Reason")}</dt><dd>{r.reason}</dd>
            <dt className="text-muted">{L("शुरू हुई", "Started")}</dt><dd>{day(r.createdAt, true)}</dd>
            {r.completedAt && <><dt className="text-muted">{L("पूरी हुई", "Completed")}</dt><dd>{day(r.completedAt, true)}</dd></>}
            <dt className="text-muted">{L("तरीक़ा", "Method")}</dt><dd>{r.mode === "gateway" ? L("पेमेंट गेटवे से मूल भुगतान माध्यम में", "Back to the original payment method via the payment gateway") : L("कारीगर UPI से भेजता है", "The artisan sends it by UPI")}</dd>
            {(r.gatewayRefundId || r.reference) && <><dt className="text-muted">{L("रेफ़रेंस", "Reference")}</dt><dd className="break-all">{r.gatewayRefundId ?? r.reference}</dd></>}
          </dl>
          <p className="text-xs text-muted">{r.mode === "gateway" ? L("बैंक के हिसाब से पैसे दिखने में कुछ कार्यदिवस लग सकते हैं।", "It can take a few working days to show in your account, depending on your bank.") : L("पैसे न मिलें तो शिकायत में “वापसी नहीं मिली” चुनिए।", "If the money does not arrive, raise a “Refund not received” complaint.")}</p>
          {r.status === "failed" && <Alert>{L("हमारी टीम को सूचित कर दिया गया है।", "Our team has been notified.")}</Alert>}
        </div>
      ))}
      <Link href={`/buyer-protection/new?order=${id}&category=refund_not_received`} className="block text-center text-sm font-semibold text-indigo-deep underline">{L("वापसी नहीं मिली? शिकायत दर्ज कीजिए", "Not received? Raise a complaint")}</Link>
    </div>
  );
}
