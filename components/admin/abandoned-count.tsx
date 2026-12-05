"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { afetch } from "@/lib/afetch";

const CountContext = createContext<number | null>(null);
export const useAbandonedCount = () => useContext(CountContext);
export const refreshAbandonedCount = () => window.dispatchEvent(new Event("abandoned-count-refresh"));

/* One shared poll for the desktop sidebar and mobile dock. No customer details are sent. */
export function AbandonedCountProvider({ children, initialCount, enabled }: { children: ReactNode; initialCount: number | null; enabled: boolean }) {
  const [count, setCount] = useState<number | null>(initialCount);
  const path = usePathname();
  useEffect(() => { setCount(initialCount); }, [initialCount]);
  useEffect(() => {
    if (!enabled) { setCount(null); return; }
    let active = true;
    let sequence = 0;
    const load = async () => {
      if (document.visibilityState === "hidden") return;
      const request = ++sequence;
      try {
        const res = await afetch("/api/admin/abandoned/count", { cache: "no-store" });
        if (!res.ok) throw new Error("Count unavailable");
        const data = await res.json();
        if (active && request === sequence) setCount(Number.isSafeInteger(data.count) && data.count >= 0 ? data.count : null);
      } catch { if (active && request === sequence) setCount(null); }
    };
    load();
    const interval = window.setInterval(load, 60_000);
    window.addEventListener("focus", load);
    window.addEventListener("abandoned-count-refresh", load);
    document.addEventListener("visibilitychange", load);
    return () => { active = false; clearInterval(interval); window.removeEventListener("focus", load); window.removeEventListener("abandoned-count-refresh", load); document.removeEventListener("visibilitychange", load); };
  }, [enabled, path]);
  return <CountContext.Provider value={count}>{children}</CountContext.Provider>;
}
