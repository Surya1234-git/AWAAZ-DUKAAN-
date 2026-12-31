"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { getArtisan, type ArtisanProfile } from "@/lib/commerce/client";
import { Skeleton, btnPrimary, useL } from "./kit";

export default function ArtisanGate({ children }: { children: (a: ArtisanProfile) => React.ReactNode }) {
  const L = useL();
  const [a, setA] = useState<ArtisanProfile | null | undefined>(undefined);
  useEffect(() => setA(getArtisan()), []);
  if (a === undefined) return <Skeleton rows={2} />;
  if (!a) return <div className="space-y-3"><p className="text-muted">{L("इस फ़ोन पर आप साइन इन नहीं हैं।", "You are not signed in on this phone.")}</p><Link href="/dashboard" className={btnPrimary}>{L("मेरी दुकान पर जाइए", "Go to My shop")}</Link></div>;
  return <>{children(a)}</>;
}
