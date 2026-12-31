import type { Metadata, Viewport } from "next";
import Link from "next/link";
import SwRegister from "@/components/SwRegister";
import "./globals.css";
import { LangProvider, LangToggle } from "@/components/LangProvider";
import { BottomNav, Bell, HeaderLinks } from "@/components/commerce/NavBar";

export const metadata: Metadata = {
  icons: { icon: "/icons/icon.svg", apple: "/icons/icon-192.png" },
  title: "आवाज़ दुकान · Awaaz Dukaan",
  description: "Voice-first online shops for Uttar Pradesh's ODOP artisans, with verifiable provenance.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#b4472b" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="hi">
      <body>
        <LangProvider>
          <SwRegister />
          <header className="site-chrome sticky top-0 z-20 border-b border-line bg-cream/95 backdrop-blur">
            <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
              <Link href="/" className="flex items-baseline gap-2">
                <span className="text-xl font-bold text-clay">आवाज़ दुकान</span>
                <span className="hidden text-sm text-muted sm:inline">Awaaz Dukaan</span>
              </Link>
              <nav className="flex items-center gap-3 text-sm font-semibold" aria-label="Main">
                <Link href="/browse" className="hidden hover:text-clay sm:inline">खोजिए</Link>
                <HeaderLinks />
                <Link href="/dashboard" className="hidden hover:text-clay sm:inline">मेरी दुकान</Link>
                <Bell />
                <LangToggle />
              </nav>
            </div>
          </header>
          <main className="mx-auto max-w-3xl px-4 pb-24 pt-6 sm:pb-6">{children}</main>
          <footer className="site-chrome mx-auto max-w-3xl px-4 pb-24 pt-4 text-xs text-muted sm:pb-10">
            Hack Uttar Pradesh 2026 · Built for ODOP artisans · <Link href="/impact" className="underline">Impact</Link> · <Link href="/buyer-protection" className="underline">Buyer Protection</Link> · <Link href="/admin" className="underline">Cooperative login</Link>
          </footer>
          <BottomNav />
        </LangProvider>
      </body>
    </html>
  );
}
