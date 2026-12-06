"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

// D-944: a page that shows live numbers (System status) asks the server again every `ms` while it is visible
export function AutoRefresh({ ms }: { ms: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => document.visibilityState === "visible" && router.refresh(), ms);
    return () => clearInterval(id);
  }, [router, ms]);
  return null;
}
