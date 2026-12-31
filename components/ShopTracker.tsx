"use client";
import { useEffect } from "react";

const isOwner = (artisanId: string): boolean => {
  try {
    return JSON.parse(localStorage.getItem("awaaz.profile") || "null")?.id === artisanId;
  } catch {
    return false;
  }
};

function send(id: string, kind: "view" | "tap") {
  try {
    fetch("/api/track", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, kind }), keepalive: true }).catch(() => {});
  } catch {
    /* analytics must never break the page */
  }
}

/** Counts one view per browser session. Skipped for the shop's own artisan and for crawlers (they do not run JS). */
export default function ShopTracker({ productId, artisanId }: { productId: string; artisanId: string }) {
  useEffect(() => {
    if (isOwner(artisanId)) return;
    try {
      const key = "awaaz.v." + productId;
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch {
      /* storage blocked: count anyway */
    }
    send(productId, "view");
  }, [productId, artisanId]);
  return null;
}

/** The WhatsApp order button. Counts a tap as an order inquiry, then follows the link normally. */
export function TapLink({ productId, artisanId, href, className, children }: { productId: string; artisanId: string; href: string; className?: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={className}
      onClick={() => {
        if (!isOwner(artisanId)) send(productId, "tap");
      }}
    >
      {children}
    </a>
  );
}
