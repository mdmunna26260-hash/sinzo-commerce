"use client";
import { useEffect, useRef, useState } from "react";
import type { CourierAccount } from "@/lib/courier-account";

/** Every booking asks explicitly, including bulk. Cancel never sends a request. */
export function useCourierAccountPicker() {
  const [description, setDescription] = useState("");
  const resolveRef = useRef<((account: CourierAccount | null) => void) | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const chooseAccount = (what: string): Promise<CourierAccount | null> => {
    if (resolveRef.current) return Promise.resolve(null);
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDescription(what);
    return new Promise((resolve) => { resolveRef.current = resolve; });
  };
  const finish = (account: CourierAccount | null) => {
    const resolve = resolveRef.current; resolveRef.current = null; setDescription(""); resolve?.(account);
    previousFocus.current?.focus(); previousFocus.current = null;
  };
  useEffect(() => { if (description) cancelRef.current?.focus(); }, [description]);
  useEffect(() => () => { resolveRef.current?.(null); resolveRef.current = null; }, []);
  const picker = description ? <div role="presentation" style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.55)", display: "grid", placeItems: "center", zIndex: 9999, padding: 16 }}>
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="courier-account-title" onKeyDown={(e) => {
      if (e.key === "Escape") { e.preventDefault(); finish(null); }
      if (e.key === "Tab") {
        const buttons = Array.from(dialogRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") || []);
        const first = buttons[0], last = buttons[buttons.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
      }
    }} style={{ background: "var(--surface, white)", color: "var(--ink, #171717)", borderRadius: 12, padding: 20, width: "min(100%, 390px)", boxShadow: "0 12px 40px #0004" }}>
      <h2 id="courier-account-title" style={{ margin: "0 0 8px", fontSize: 19 }}>Choose Steadfast account</h2>
      <p style={{ margin: "0 0 16px" }}>{description}</p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <button type="button" className="abtn primary" onClick={() => finish("primary")}>Account 1</button>
        <button type="button" className="abtn primary" onClick={() => finish("secondary")}>Account 2</button>
        <button type="button" className="abtn primary" onClick={() => finish("tertiary")}>Account 3</button>
        <button type="button" className="abtn" ref={cancelRef} onClick={() => finish(null)}>Cancel</button>
      </div>
    </div>
  </div> : null;
  return { chooseAccount, picker };
}
