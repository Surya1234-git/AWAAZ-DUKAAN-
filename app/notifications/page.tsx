"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Empty, Skeleton, card, day, useL, useLabel, btnGhost } from "@/components/commerce/kit";
import { api, getArtisan, getBuyer } from "@/lib/commerce/client";
import type { Notification } from "@/lib/commerce/types";

export default function Notifications() {
  const L = useL();
  const lb = useLabel();
  const [list, setList] = useState<Notification[] | null>(null);
  const [who, setWho] = useState<"buyer" | "artisan" | null>(null);
  const load = useCallback(async (w: "buyer" | "artisan") => {
    const r = await api<{ notifications: Notification[] }>("/api/notifications", { who: w });
    setList(r.ok ? r.data.notifications : []);
  }, []);
  useEffect(() => {
    const w = getBuyer() ? "buyer" : getArtisan() ? "artisan" : null;
    setWho(w);
    if (w) load(w); else setList([]);
  }, [load]);
  async function markAll() { if (who) { await api("/api/notifications", { body: {}, who }); load(who); } }
  async function markOne(id: string) { if (who) await api("/api/notifications", { body: { ids: [id] }, who }); }
  const both = Boolean(getBuyer() && getArtisan());
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2"><h1 className="text-2xl font-bold">{L("सूचनाएँ", "Notifications")}</h1>{list?.some((n) => !n.read) && <button className={btnGhost} onClick={markAll}>{L("सब पढ़ा", "Mark all read")}</button>}</div>
      {both && <div role="group" className="flex overflow-hidden rounded-full border border-line text-sm font-semibold">{(["buyer", "artisan"] as const).map((w) => <button key={w} aria-pressed={who === w} onClick={() => { setWho(w); setList(null); load(w); }} className={`min-h-10 flex-1 ${who === w ? "bg-indigo-deep text-white" : "bg-white"}`}>{w === "buyer" ? L("ख़रीदार", "As buyer") : L("कारीगर", "As artisan")}</button>)}</div>}
      {!list ? <Skeleton /> : list.length === 0 ? <Empty icon="🔔" title={L("कोई सूचना नहीं", "No notifications")} body={who ? undefined : L("ऑर्डर करने या दुकान में साइन इन करने पर यहाँ दिखेंगी।", "They will show up here once you order or sign in to your shop.")} /> : (
        <ul className="space-y-2">{list.map((n) => (
          <li key={n.id}><Link href={n.link ?? "#"} onClick={() => markOne(n.id)} className={`${card} block !p-3 ${n.read ? "" : "border-clay bg-cream"}`}>
            <div className="flex items-start justify-between gap-2"><span className="font-semibold">{lb(n.title)}</span>{!n.read && <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full bg-clay" aria-label={L("नई", "New")} />}</div>
            <p className="text-sm text-muted">{lb(n.body)}</p><p className="mt-1 text-xs text-muted">{day(n.createdAt, true)}</p>
          </Link></li>
        ))}</ul>
      )}
    </div>
  );
}
