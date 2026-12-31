"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useL } from "./kit";
import { api, getArtisan, getBuyer } from "@/lib/commerce/client";

/** Notification bell for the top bar: unread count for whoever is signed in on this phone. */
export function Bell() {
  const L = useL();
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    const tick = async () => {
      const who = getBuyer() ? "buyer" : getArtisan() ? "artisan" : null;
      if (!who || document.hidden) return;
      const r = await api<{ unread: number }>("/api/notifications", { who });
      if (live && r.ok) setN(r.data.unread);
    };
    tick();
    const t = setInterval(tick, 60_000);
    return () => { live = false; clearInterval(t); };
  }, []);
  return (
    <Link href="/notifications" aria-label={n ? L(`${n} नई सूचनाएँ`, `${n} unread notifications`) : L("सूचनाएँ", "Notifications")} className="relative inline-flex h-10 w-10 items-center justify-center rounded-full hover:bg-sand">
      <span aria-hidden className="text-lg">🔔</span>
      {n > 0 && <span className="absolute right-0 top-0 min-w-5 rounded-full bg-clay px-1 text-center text-[11px] font-bold leading-5 text-white">{n > 9 ? "9+" : n}</span>}
    </Link>
  );
}

/** Desktop links in the header. */
export function HeaderLinks() {
  const L = useL();
  return (
    <>
      <Link href="/my-orders" className="hidden hover:text-clay sm:inline">{L("मेरे ऑर्डर", "My orders")}</Link>
      <Link href="/buyer-protection" className="hidden hover:text-clay sm:inline">{L("सुरक्षा केंद्र", "Buyer Protection")}</Link>
    </>
  );
}

/** Mobile-first bottom tabs: Home, Explore, My Orders, Buyer Protection, Profile. */
export function BottomNav() {
  const L = useL();
  const path = usePathname() ?? "/";
  const items = [
    { href: "/", icon: "🏠", label: L("होम", "Home"), on: path === "/" },
    { href: "/browse", icon: "🔎", label: L("खोजिए", "Explore"), on: path.startsWith("/browse") || path.startsWith("/shop") || path.startsWith("/checkout") },
    { href: "/my-orders", icon: "📦", label: L("ऑर्डर", "Orders"), on: path.startsWith("/my-orders") || path.startsWith("/refunds") },
    { href: "/buyer-protection", icon: "🛡️", label: L("सुरक्षा", "Protection"), on: path.startsWith("/buyer-protection") || path.startsWith("/complaints") || path.startsWith("/government-help") },
    { href: "/dashboard", icon: "👤", label: L("मेरी दुकान", "My shop"), on: path.startsWith("/dashboard") },
  ];
  return (
    <nav aria-label={L("नीचे का मेनू", "Bottom menu")} className="site-chrome fixed inset-x-0 bottom-0 z-20 border-t border-line bg-cream/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden">
      <ul className="mx-auto grid h-14 max-w-3xl grid-cols-5">
        {items.map((i) => (
          <li key={i.href}>
            <Link href={i.href} aria-current={i.on ? "page" : undefined} className={`flex h-full flex-col items-center justify-center text-[11px] font-semibold leading-tight ${i.on ? "text-clay" : "text-muted"}`}>
              <span aria-hidden className="text-lg leading-none">{i.icon}</span>
              {i.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
