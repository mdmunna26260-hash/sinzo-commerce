"use client";
import { STORE_TIME_ZONE } from "@/lib/dhaka-time";

/* Explicit timezone keeps SSR and browser output consistent across locations. */
export function FmtDate({ iso, mode = "datetime" }: { iso: string | Date; mode?: "datetime" | "date" | "time" }) {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (isNaN(d.getTime())) return <span>—</span>;
  const o: Intl.DateTimeFormatOptions = mode === "date" ? { day: "numeric", month: "short", year: "numeric" } :
    mode === "time" ? { hour: "2-digit", minute: "2-digit" } :
    { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" };
  return <span>{d.toLocaleString("en-GB", { ...o, timeZone: STORE_TIME_ZONE })}</span>;
}
