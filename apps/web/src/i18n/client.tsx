"use client";
import { createContext, useContext, useMemo } from "react";
import { translator } from "./t";
import type { Lang, Place, T } from "./t";

// E7f: client components read the language the server chose (layout.tsx) from this context; D-916: and the place
const LangContext = createContext<{ lang: Lang; place: Place }>({ lang: "en", place: "local" });

export function LangProvider({ lang, place = "local", children }: { lang: Lang; place?: Place; children: React.ReactNode }) {
  const value = useMemo(() => ({ lang, place }), [lang, place]);
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export function useT(): T {
  const { lang, place } = useContext(LangContext);
  return useMemo(() => translator(lang, place), [lang, place]);
}
