"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

type Prize = { code: string | null; percent: number; expiresAt: string; cap: number; used: boolean };
const ID_KEY = "sinzo_spin_browser_v1";
const PRIZE_KEY = "sinzo_spin_prize_v1";
const DISMISS_KEY = "sinzo_spin_dismissed_v1";
const VALUES = [3, 5, 8, 10, 15, 0];
// Honour any coupons issued by an earlier preview rather than silently losing them.
const ACCEPTED_VALUES = [...VALUES, 20, 25, 30];

export default function SpinWheel({ enabled }: { enabled: boolean }) {
  const path = usePathname();
  const allowed = enabled && !/^\/(admin|api|checkout|order|invoice)(\/|$)/.test(path || "");
  const [open, setOpen] = useState(false);
  const [prize, setPrize] = useState<Prize | null>(null);
  const [busy, setBusy] = useState(false);
  const [angle, setAngle] = useState(0);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const closeButton = useRef<HTMLButtonElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(PRIZE_KEY);
      if (stored) {
        const p = JSON.parse(stored);
        if ((typeof p?.code === "string" || (p?.percent === 0 && p?.code === null)) && ACCEPTED_VALUES.includes(p.percent) && typeof p.expiresAt === "string") {
          setPrize(p); const index = VALUES.indexOf(p.percent); if (index >= 0) setAngle(-index * 60);
        }
      }
      if (allowed && !stored && !localStorage.getItem(DISMISS_KEY)) timer.current = setTimeout(() => setOpen(true), 5000);
    } catch { /* Storage unavailable: spinning is disabled, rather than promising one spin. */ }
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [allowed]);

  // A coupon may have been redeemed in checkout since it was saved locally.
  useEffect(() => {
    if (!open || !allowed || !prize) return;
    let cancelled = false;
    try {
      const id = localStorage.getItem(ID_KEY);
      if (id) fetch("/api/spin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ browserId: id }) })
        .then(r => r.ok ? r.json() : null).then(result => {
          if (!cancelled && result?.code === prize.code && ACCEPTED_VALUES.includes(result.percent)) {
            setPrize(result); try { localStorage.setItem(PRIZE_KEY, JSON.stringify(result)); } catch {}
          }
        }).catch(() => {});
    } catch {}
    return () => { cancelled = true; };
  }, [open, allowed, prize?.code]);

  useEffect(() => {
    if (!open || !allowed) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButton.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) { setOpen(false); try { localStorage.setItem(DISMISS_KEY, "1"); } catch {} }
      if (e.key !== "Tab" || !dialog.current) return;
      const controls = Array.from(dialog.current.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], [tabindex="0"]'));
      if (!controls.length) { e.preventDefault(); return; }
      const first = controls[0], last = controls[controls.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = before; previouslyFocused?.focus(); };
  }, [open, allowed, busy]);

  if (!allowed) return null;
  const close = () => { if (busy) return; setOpen(false); try { localStorage.setItem(DISMISS_KEY, "1"); } catch {} };
  const spin = async () => {
    if (busy || prize) return;
    setBusy(true); setError("");
    try {
      let id = localStorage.getItem(ID_KEY);
      if (!id || !/^[a-f0-9]{64}$/.test(id)) {
        const bytes = new Uint8Array(32); crypto.getRandomValues(bytes);
        id = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
        localStorage.setItem(ID_KEY, id);
      }
      const r = await fetch("/api/spin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ browserId: id }) });
      const result = await r.json();
      if (!r.ok || !ACCEPTED_VALUES.includes(result.percent) || (result.percent !== 0 && !result.code) || (result.percent === 0 && result.code !== null) || !result.expiresAt) throw new Error(result.error || "Please try again.");
      // Save immediately: navigation or a lost animation must not lose the reward.
      localStorage.setItem(PRIZE_KEY, JSON.stringify(result));
      const index = VALUES.indexOf(result.percent);
      if (index >= 0) setAngle(1800 - index * 60);
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      await new Promise(resolve => setTimeout(resolve, reduced ? 0 : 3100));
      setPrize(result);
    } catch (e: any) { setError(e?.message || "Please allow browser storage and try again."); }
    finally { setBusy(false); }
  };
  const expired = prize && prize.percent !== 0 && (prize.used || new Date(prize.expiresAt).getTime() <= Date.now());
  const copy = async () => { try { await navigator.clipboard.writeText(prize!.code!); setCopied(true); } catch { setError("Select and copy the coupon code below."); } };
  return <>
    <button ref={launcher} className="spin-launcher" type="button" onClick={() => setOpen(true)} aria-label="Open discount spin wheel">✦ <span>Spin &amp; save</span></button>
    {open && <div className="spin-overlay" onClick={close}>
      <div className="spin-dialog" ref={dialog} role="dialog" aria-modal="true" aria-labelledby="spin-title" onClick={e => e.stopPropagation()}>
        <button ref={closeButton} type="button" className="spin-close" onClick={close} disabled={busy} aria-label="Close spin wheel">×</button>
        <div className="spin-eyebrow">A little something for you</div>
        <h2 id="spin-title">Spin &amp; save</h2>
        <p className="spin-intro">Try your luck for a discount, up to ৳300 off.</p>
        <div className="spin-wheel-wrap" aria-hidden="true">
          <div className="spin-pointer" />
          <div className="spin-wheel-disc" style={{ transform: `rotate(${angle}deg)` }}>
            {VALUES.map((value, i) => <span key={value} style={{ transform: `translate(-50%, -50%) rotate(${i * 60}deg) translateY(-84px) rotate(${-i * 60}deg)` }}>{value === 0 ? "No discount" : `${value}%`}</span>)}
            <div className="spin-wheel-center">SINZO</div>
          </div>
        </div>
        <div aria-live="polite" className="spin-result">
          {!prize ? <><button type="button" className="spin-action" onClick={spin} disabled={busy}>{busy ? "Spinning…" : "Spin the wheel"}</button><p>One spin per browser · winning coupon valid 24 hours</p></> : <>
            <h3>{prize.percent === 0 ? "No discount this time" : expired ? (prize.used ? "Coupon already used" : "Coupon expired") : `You won ${prize.percent}% off`}</h3>
            {prize.percent === 0 && <p>Thank you for trying. This browser has used its one spin.</p>}
            {!expired && prize.percent !== 0 && <><p>Up to ৳300 off products · valid until {new Date(prize.expiresAt).toLocaleString("en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} (BD time)</p><div className="spin-code"><code>{prize.code}</code><button type="button" onClick={copy}>{copied ? "Copied" : "Copy"}</button></div><p>Enter this code at checkout. One use; excludes delivery. Cannot combine with another coupon.</p></>}
          </>}
          {error && <p className="spin-error" role="alert">{error}</p>}
        </div>
      </div>
    </div>}
  </>;
}
