"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/commerce/client";
import { useL } from "./kit";

type S = { new: number; preparing: number; shipped: number; pendingComplaints: number; delayed: number; total: number };

/** Orders card for the existing artisan dashboard. Quiet when there is nothing to do. */
export default function CommerceSummary() {
  const L = useL();
  const [s, setS] = useState<S | null>(null);
  useEffect(() => { api<{ summary: S }>("/api/artisan/orders", { who: "artisan" }).then((r) => r.ok && setS(r.data.summary)); }, []);
  const hot = (s?.new ?? 0) + (s?.pendingComplaints ?? 0) + (s?.delayed ?? 0) > 0;
  return (
    <section aria-label={L("ऑर्डर", "Orders")} className={`rounded-2xl border bg-white p-4 ${hot ? "border-clay" : "border-line"}`}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-bold">{L("ऑर्डर और शिकायतें", "Orders and complaints")}</h2>
        <Link href="/dashboard/orders" className="inline-flex min-h-11 items-center rounded-full bg-indigo-deep px-5 text-sm font-semibold text-white">{L("खोलिए", "Open")}</Link>
      </div>
      {!s ? <p className="mt-1 text-sm text-muted">…</p> : s.total === 0 ? <p className="mt-1 text-sm text-muted">{L("अभी कोई ऑर्डर नहीं। ख़रीदार “अभी ख़रीदिए” दबाएँगे तो यहाँ दिखेगा।", "No orders yet. They will appear here when buyers use “Buy now”.")}</p> : (
        <ul className="mt-2 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
          <li className={s.new ? "font-bold text-clay" : "text-muted"}>{L("नए", "New")}: {s.new}</li>
          <li>{L("तैयारी", "Preparing")}: {s.preparing}</li>
          <li>{L("भेजे", "Shipped")}: {s.shipped}</li>
          <li className={s.pendingComplaints ? "font-bold text-bad" : "text-muted"}>{L("शिकायतें", "Complaints")}: {s.pendingComplaints}</li>
          {s.delayed > 0 && <li className="col-span-2 font-bold text-warn">{L(`${s.delayed} ऑर्डर देर से हैं`, `${s.delayed} order(s) delayed`)}</li>}
        </ul>
      )}
    </section>
  );
}
