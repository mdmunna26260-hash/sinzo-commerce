"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useCart } from "@/components/store";
import { CUSTOMER_ACCOUNTS_PAUSED, CUSTOMER_ACCOUNTS_PAUSED_MESSAGE } from "@/lib/customer-account-policy";
import { imgSrc, imgSrcSet } from "@/components/img-src";

type RecentItem = { id: number; slug: string; title: string; image?: string; price: number };

export default function GuestAccount() {
  const [recent, setRecent] = useState<RecentItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const { count, ready } = useCart();
  const [orderCode, setOrderCode] = useState("");
  const [phone, setPhone] = useState("");
  const [tracking, setTracking] = useState(false);
  const [trackError, setTrackError] = useState("");
  const [trackResult, setTrackResult] = useState<{ code: string; status: string } | null>(null);
  const trackLock = useRef(false);
  const checkOrder = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (trackLock.current) return;
    trackLock.current = true; setTracking(true); setTrackError(""); setTrackResult(null);
    try {
      const response = await fetch("/api/track/status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: orderCode, phone }) });
      const data = await response.json();
      if (!response.ok || !data.order) setTrackError(data.error || "Could not find that order. Please try again.");
      else setTrackResult({ code: data.order.code, status: data.order.status });
    } catch { setTrackError("Could not check the order. Please try again."); }
    finally { trackLock.current = false; setTracking(false); }
  };
  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem("sz_recent") || "[]");
      if (Array.isArray(stored)) setRecent(stored.filter((item: any) =>
        Number.isInteger(item?.id) && item.id > 0 && typeof item.slug === "string" &&
        typeof item.title === "string" && Number.isFinite(Number(item.price))
      ).slice(0, 8));
    } catch { /* History is optional and may be unavailable in private browsing. */ }
    setLoaded(true);
  }, []);

  return <main className="container guest-account" id="main">
    <div className="guest-account-heading">
      <div className="eyebrow">My account</div>
      <h1>Welcome, guest</h1>
      <p>{CUSTOMER_ACCOUNTS_PAUSED ? "Shop and track an order without signing in." : "Shop and track an order without signing in, or sign in to your account."}</p>
    </div>
    <section className="guest-account-actions" aria-label="Guest account options">
      <a className="guest-account-card" href="#guest-track">
        <span className="guest-account-icon" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4m11 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4" /></svg></span>
        <span><strong>Track an order</strong><small>Use your order code and mobile number</small></span><span className="guest-account-arrow" aria-hidden="true">↓</span>
      </a>
      <Link className="guest-account-card" href="/cart">
        <span className="guest-account-icon" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M5 7h14l1 13H4L5 7zM9 7V5a3 3 0 0 1 6 0v2" /></svg></span>
        <span><strong>Your cart</strong><small>{!ready ? "Loading your cart…" : count ? `${count} ${count === 1 ? "item" : "items"} in your cart` : "Your cart is empty"}</small></span><span className="guest-account-arrow" aria-hidden="true">→</span>
      </Link>
    </section>
    <section className="guest-account-track" id="guest-track" aria-labelledby="guest-track-title">
      <h2 id="guest-track-title">Track an order</h2>
      <p>Enter your order code and the mobile number used at checkout.</p>
      <form className="guest-track-form" onSubmit={checkOrder}>
        <label>Order code<input value={orderCode} onChange={event => setOrderCode(event.target.value)} placeholder="ORD-1234" autoCapitalize="characters" required maxLength={64} /></label>
        <label>Mobile number<input value={phone} onChange={event => setPhone(event.target.value)} placeholder="01XXXXXXXXX" type="tel" autoComplete="tel" inputMode="tel" required maxLength={24} /></label>
        <button className="btn" type="submit" disabled={tracking}>{tracking ? "Checking…" : "Check status"}</button>
      </form>
      {trackError && <p className="guest-track-error" role="alert">{trackError}</p>}
      {trackResult && <div className="guest-track-result" role="status"><strong>{trackResult.code}</strong><span>{trackResult.status.replace(/_/g, " ")}</span></div>}
      <Link className="guest-track-more" href="/track">More tracking options →</Link>
    </section>
    <section className="guest-account-signin" aria-labelledby="guest-signin-title">
      {CUSTOMER_ACCOUNTS_PAUSED ? <div><h2 id="guest-signin-title">Account access temporarily paused</h2><p>{CUSTOMER_ACCOUNTS_PAUSED_MESSAGE}</p></div> : <>
        <div><h2 id="guest-signin-title">Have an account?</h2><p>Sign in to see your account details and order history.</p></div>
        <div className="guest-account-buttons"><Link href="/login" className="btn">Sign in</Link><Link href="/login?mode=register" className="btn btn-outline">Create account</Link></div>
      </>}
    </section>
    <section className="guest-account-recent" aria-labelledby="guest-recent-title">
      <div className="guest-account-recent-heading"><div><div className="eyebrow">Continue browsing</div><h2 id="guest-recent-title">Recently viewed</h2></div><Link href="/products">Shop all →</Link></div>
      <p className="guest-account-recent-note">Saved on this browser only.</p>
      {!loaded ? <p className="guest-account-empty" aria-live="polite">Loading your recent items…</p> : recent.length ? <div className="guest-recent-grid">
        {recent.map((item) => <Link key={item.id} className="guest-recent-item" href={"/products/" + encodeURIComponent(item.slug)}>
          {typeof item.image === "string" && item.image ? <img src={imgSrc(item.image, 300)} srcSet={imgSrcSet(item.image, [200, 300, 400, 600])} sizes="(max-width: 600px) 42vw, 180px" alt="" loading="lazy" decoding="async" width={180} height={225} /> : <span className="guest-recent-placeholder" aria-hidden="true" />}
          <strong>{item.title}</strong><span>৳{Math.round(Number(item.price)).toLocaleString("en-IN")}</span>
        </Link>)}
      </div> : <div className="guest-account-empty"><p>No recently viewed products on this browser yet.</p><Link href="/products">Explore products →</Link></div>}
    </section>
  </main>;
}
