"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useCart, setTrackingEmail, trackEvent } from "./store";
import { useOpenCartDrawer } from "./cart-drawer";
import { openCartOnClick } from "./cart-drawer-link";
import { ThemeIconToggle } from "./theme-toggle";
import StoreSearch from "./store-search";
import { telLink, waLink } from "@/lib/phone";
import { normalizeAnnouncementCopy } from "@/lib/announcement-copy";
import type { NavCategory } from "@/lib/category-tree";
import MobileCategoryNav from "./mobile-category-nav";

export type HeaderCfg = { storeName: string; announcement?: string; categories: NavCategory[] };

export function Announcement({ text, className = "" }: { text?: string; className?: string }) {
  if (!text) return null;
  const displayText = normalizeAnnouncementCopy(text);
  // The hero-bottom bar is intentionally static and keeps its existing layout.
  if (className.split(/\s+/).includes("announce-hero-bottom")) {
    return (
      <div className={"announce " + className}>
        <div className="announce-track" aria-hidden="true">
          <span className="announce-item">{displayText}<i className="announce-dot" aria-hidden>◆</i></span>
        </div>
        <span className="sr-only">{displayText}</span>
      </div>
    );
  }
  // Each identical group fills at least a viewport, so even a short merchant
  // message loops without a blank gap. Assistive technology reads the text once.
  const messages = displayText.split("·").map((part) => part.trim()).filter(Boolean);
  return (
    <div className={"announce announce-top" + (className ? " " + className : "")}>
      <div className="announce-track" aria-hidden="true">
        {[0, 1].map((copy) => (
          <div className="announce-group" key={copy}>
            {(messages.length ? messages : [displayText]).map((message, index) => (
              <span className="announce-item" key={index}>
                <span>{message}</span><i className="announce-dot">◆</i>
              </span>
            ))}
          </div>
        ))}
      </div>
      <span className="sr-only">{displayText}</span>
    </div>
  );
}

/* Admin-only dashboard shortcut on the storefront header.
   Visible only when the visitor has a valid admin session
   (cookie on production, or ?t= / saved token elsewhere).
   Result is cached in sessionStorage (10 min) so the 99% of visitors
   who are NOT admins don't hit /api/admin/whoami on every page load. */
function AdminDashLink() {
  const [state, setState] = useState<{ show: boolean; href: string }>({ show: false, href: "/admin/dashboard" });
  useEffect(() => {
    (async () => {
      try {
        const cached = sessionStorage.getItem("sz_admin_whoami");
        if (cached && Date.now() - JSON.parse(cached).at < 10 * 60 * 1000) {
          if (JSON.parse(cached).ok) setState((s) => ({ ...s, show: true }));
          return;
        }
      } catch {}
      let token = "";
      try { token = new URLSearchParams(location.search).get("t") || ""; } catch {}
      if (!token) { try { token = localStorage.getItem("sz_admin_token") || ""; } catch {} }
      try {
        const headers: HeadersInit = token ? { Authorization: "Bearer " + token } : {};
        const r = await fetch("/api/admin/whoami", { headers });
        if (r.ok) {
          const j = await r.json();
          if (j?.ok) {
            try { sessionStorage.setItem("sz_admin_whoami", JSON.stringify({ ok: true, at: Date.now() })); } catch {}
            // never put the session token in a link: it ends up in history, Referer and nginx logs
            setState({ show: true, href: "/admin/dashboard" });
            return;
          }
        }
        try { sessionStorage.setItem("sz_admin_whoami", JSON.stringify({ ok: false, at: Date.now() })); } catch {}
      } catch {}
    })();
  }, []);
  if (!state.show) return null;
  return (
    <Link href={state.href} className="icon-btn" title="Admin dashboard" aria-label="Admin dashboard">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/></svg>
    </Link>
  );
}

export function Header({ storeName, categories }: { storeName: string; categories: NavCategory[] }) {
  const { count, ready } = useCart();
  const openCart = useOpenCartDrawer();
  const path = usePathname();
  /* hide header on scroll down, show on scroll up (product page + all pages) */
  const [hid, setHid] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const scrolledRef = useRef(false);
  const lastY = useRef(0);
  /* cart badge pop when count increases (waits for cart hydration, no pop on page loads) */
  const [pop, setPop] = useState(false);
  const prevCount = useRef<number | null>(null);
  useEffect(() => {
    if (!ready) return;
    if (prevCount.current === null) { prevCount.current = count; return; }
    if (count > prevCount.current) {
      prevCount.current = count;
      setPop(true);
      const t = setTimeout(() => setPop(false), 400);
      return () => clearTimeout(t);
    }
    prevCount.current = count;
  }, [count, ready]);
  useEffect(() => {
    lastY.current = window.scrollY;
    const syncBackground = (y: number) => {
      const next = y > 24;
      if (next !== scrolledRef.current) {
        scrolledRef.current = next;
        setScrolled(next);
      }
    };
    // A restored scroll position can already be past the threshold on mount.
    syncBackground(lastY.current);
    let frame: number | null = null;
    const onScroll = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        const y = window.scrollY;
        syncBackground(y);
        if (Math.abs(y - lastY.current) >= 8) { // ignore tiny scrolls
          setHid(y > lastY.current && y > 120);
          lastY.current = y;
        }
        frame = null;
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, []);
  const [open, setOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => { setOpen(false); setSearchOpen(false); }, [path]);

  /* Keep keyboard focus and scrolling inside the open drawer. */
  const burgerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLElement>(null);
  const closeMenuRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeMenuRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); setOpen(false); return; }
      if (e.key !== "Tab") return;
      const focusable = menuRef.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled])');
      if (!focusable?.length) return;
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (e.shiftKey && (document.activeElement === first || !menuRef.current?.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (document.activeElement === last || !menuRef.current?.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
    };
    const onResize = () => { if (window.innerWidth > 900) setOpen(false); };
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
      burgerRef.current?.focus();
    };
  }, [open]);


  return (
    <>
      <header className={"header" + (scrolled ? " scrolled" : "") + (hid ? " hid" : "")}>
        <div className="container header-inner">
          <button ref={burgerRef} type="button" className="burger icon-btn" aria-label="Open menu" aria-expanded={open} aria-controls="store-mobile-menu" onClick={() => { setHid(false); setOpen(true); }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h12"/></svg>
          </button>
          <Link prefetch href="/" className="logo">{storeName}</Link>
          <nav className="nav">
            <Link prefetch href="/products" className={path === "/products" ? "active" : ""}>Shop All</Link>
            {categories.slice(0, 4).map((c) => (
              <Link key={c.slug} href={"/products?category=" + c.slug} className={path === "/products" ? "" : ""}>{c.name}</Link>
            ))}
            <Link prefetch href="/track">Track Order</Link>
          </nav>
          <div className="header-actions">
            <AdminDashLink />
            <ThemeIconToggle />
            <button className="icon-btn" aria-label="Search" onClick={() => setSearchOpen(true)}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>
            </button>
            <Link prefetch href="/account" className="icon-btn" aria-label="Account" title="My Account">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
            </Link>
            <Link prefetch href="/cart" className="icon-btn" aria-label={count ? `Cart, ${count} ${count === 1 ? "item" : "items"}` : "Cart"} onClick={(e) => openCartOnClick(e, openCart)}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 7h12l1 13H5L6 7z"/><path d="M9 7V5a3 3 0 0 1 6 0v2"/></svg>
              {count > 0 && <span aria-hidden="true" className={"cart-badge" + (pop ? " pop" : "")}>{count > 99 ? "99+" : count}</span>}
            </Link>
          </div>
        </div>
      </header>
      {open && (
        <div className="mobile-menu-overlay" onClick={() => setOpen(false)}>
          <aside id="store-mobile-menu" ref={menuRef} className="mobile-menu-drawer" role="dialog" aria-modal="true" aria-label="Store menu" onClick={(e) => e.stopPropagation()}>
            <div className="mobile-menu-heading">
              <span className="logo">{storeName}</span>
              <button ref={closeMenuRef} type="button" className="mobile-menu-close" aria-label="Close menu" onClick={() => setOpen(false)}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
              </button>
            </div>
            <nav className="mobile-nav" aria-label="Mobile navigation">
              <Link href="/products" onClick={() => setOpen(false)}>Shop All</Link>
              <MobileCategoryNav categories={categories} onNavigate={() => setOpen(false)} />
              <div className="mobile-nav-divider" />
              <Link href="/track" onClick={() => setOpen(false)}>Track Order</Link>
              <Link href="/account" onClick={() => setOpen(false)}>My Account</Link>
              <Link href="/cart" onClick={() => setOpen(false)}>Cart{count > 0 ? ` (${count})` : ""}</Link>
            </nav>
          </aside>
        </div>
      )}

      {searchOpen && <StoreSearch categories={categories} onClose={() => setSearchOpen(false)} />}
    </>
  );
}

export function Footer({ cfg }: { cfg: any }) {
  const store = cfg?.store || {};
  const [email, setEmail] = useState("");
  const [msg, setMsg] = useState("");
  const [subscribing, setSubscribing] = useState(false);
  const subscribe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (subscribing) return;
    setSubscribing(true);
    try {
      const r = await fetch("/api/newsletter", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
      /* The email they just gave us is a strong Meta match key for every later event in
         this browser, and it makes the Lead event itself matchable. */
      if (r.ok) { setMsg("Thank you — you're on the list."); setTrackingEmail(email); setEmail(""); trackEvent("Lead", { content_name: "newsletter" }); }
      else setMsg("Please enter a valid email.");
    } catch { setMsg("Something went wrong."); }
    setSubscribing(false);
  };
  return (
    <footer className="footer">
      <div className="container">
        <div className="footer-grid">
          <div>
            <div className="logo" style={{ fontSize: 22 }}>{store.name}</div>
            <p className="about">{store.footerText}</p>
          </div>
          <div>
            <h3 className="ft-h">Shop</h3>
            {(cfg?._nav?.categories || []).slice(0, 5).map((c: any) => (
              <Link prefetch key={c.slug} href={"/products?category=" + c.slug}>{c.name}</Link>
            ))}
            <Link prefetch href="/products">All Products</Link>
          </div>
          <div>
            <h3 className="ft-h">Help</h3>
            <Link prefetch href="/track">Track Order</Link>
            <Link prefetch href="/returns">Returns &amp; Exchange</Link>
            <Link prefetch href="/blog">Journal</Link>
            {store.whatsapp && <a href={waLink(store.whatsapp)} target="_blank" rel="noreferrer noopener">WhatsApp Support</a>}
          </div>
          <div>
            <h3 className="ft-h">Contact</h3>
            <a href={"mailto:" + store.email}>{store.email}</a>
            <a href={telLink(store.phone)}>{store.phone}</a>
            <a href={store.facebook} target="_blank" rel="noreferrer">Facebook</a>
            <a href={store.instagram} target="_blank" rel="noreferrer">Instagram</a>
          </div>
        </div>
      </div>
      <div className="newsletter">
        <div className="container nl-grid">
          <div>
            <div className="eyebrow" style={{ opacity: .75 }}>Newsletter</div>
            <h2>Join the {store.name || "SINZO"} list</h2>
            <p>News about new collections and updates from {store.name || "SINZO"}.</p>
          </div>
          <div>
            <form onSubmit={subscribe}>
              <input type="email" required placeholder="Your email address" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email" disabled={subscribing} />
              <button type="submit" disabled={subscribing} aria-busy={subscribing || undefined}>
                {subscribing ? <span className="spinner" aria-hidden="true" /> : "Subscribe →"}
              </button>
            </form>
            {msg && <div className="form-note">{msg}</div>}
          </div>
        </div>
      </div>
      <div className="container">
        <div className="footer-bottom">
          <span>© {new Date().getFullYear()} {store.name}. All rights reserved.</span>
          <span>Cash on Delivery across Bangladesh · {store.address}</span>
        </div>
      </div>
    </footer>
  );
}

/* Scroll-to-top button: hidden at the top of the page, fades in after the user
   scrolls down, click scrolls smoothly back to the top. */
export function ScrollToTop() {
  const pathname = usePathname();
  const isProductDetail = /^\/products\/[^/]+\/?$/.test(pathname || "");
  const [show, setShow] = useState(false);
  useEffect(() => {
    const onScroll = () => setShow(window.scrollY > 480);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  if (isProductDetail) return null;
  return (
    <button
      type="button"
      className={"to-top" + (show ? " show" : "")}
      aria-label="Back to top"
      title="Back to top"
      onClick={() => window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" })}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>
    </button>
  );
}
