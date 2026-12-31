"use client";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { t as translate, type Lang } from "@/lib/i18n";

type Ctx = { lang: Lang; setLang: (l: Lang) => void; t: (k: string) => string };
const LangContext = createContext<Ctx>({ lang: "hi", setLang: () => {}, t: (k) => k });

export function LangProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>("hi");
  useEffect(() => {
    try {
      const saved = localStorage.getItem("awaaz.lang");
      if (saved === "hi" || saved === "en") setLangState(saved);
    } catch {
      /* storage blocked */
    }
  }, []);
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try {
      localStorage.setItem("awaaz.lang", l);
    } catch {
      /* storage blocked */
    }
  }, []);
  const t = useCallback((k: string) => translate(k, lang), [lang]);
  return <LangContext.Provider value={{ lang, setLang, t }}>{children}</LangContext.Provider>;
}

export const useLang = () => useContext(LangContext);

export function LangToggle() {
  const { lang, setLang } = useLang();
  return (
    <div role="group" aria-label="Language" className="flex overflow-hidden rounded-full border border-line bg-white text-sm">
      {(["hi", "en"] as const).map((l) => (
        <button
          key={l}
          onClick={() => setLang(l)}
          aria-pressed={lang === l}
          className={`px-3 py-1.5 font-medium ${lang === l ? "bg-indigo-deep text-white" : "text-ink"}`}
        >
          {l === "hi" ? "हिन्दी" : "English"}
        </button>
      ))}
    </div>
  );
}
