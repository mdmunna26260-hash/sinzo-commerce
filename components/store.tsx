"use client";
import React, { createContext, useContext, useEffect, useState, useCallback } from "react";
import { safeTrackingUrl } from "@/lib/recovery-client";
import { imgSrc } from "@/components/img-src";
import { updateCartLine } from "@/lib/cart-lines";
import { cartComboQuote } from "@/lib/combo";
import { metaEmail, metaExternalId, metaPersonName, metaPhone } from "@/lib/meta-match";

/* ============ Client-side tracking service (Meta Pixel + GA4 + GTM + server CAPI) ============ */
export function getCfg(): any {
  try { return JSON.parse(document.getElementById("sz-cfg")?.textContent || "{}"); } catch { return {}; }
}
function genEventId(): string {
  return "ev_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 10);
}
/** Generate a purchase event id up-front: browser pixel + server CAPI share it (dedup). */
export function newEventId(): string {
  return genEventId();
}

/* ---- Advanced matching cache ----
   Every identifier we learn is cached in localStorage the moment we know it
   (login / register / checkout prefill / account / order-success) and then:
   1. fbq('init', pixel, { em, ph, fn, ln, external_id, country }) → Meta advanced matching
   2. forwarded to /api/track/event → CAPI em + ph + fn/ln + external_id (same persona)

   WHY THE VISITOR ID MATTERS
   --------------------------
   AddToCart / ViewContent / InitiateCheckout usually happen BEFORE the shopper has typed
   a phone or an email. With no identifier at all, Meta received those events with only
   fbp/IP/UA and reported "Send missing user data parameters". sz_uid is a first-party,
   anonymous id (no PII) created in the <head> snippet and shared by the browser pixel and
   the server, so even a guest's events join one stable Meta profile. */
export function getVisitorId(): string {
  try {
    const m = document.cookie.match(/(?:^|; )sz_uid=([^;]*)/);
    const id = m ? metaExternalId(decodeURIComponent(m[1])) : undefined;
    if (id) return id;
  } catch {}
  /* The head snippet normally creates it before any event fires; this is the fallback
     for pages rendered without it (pixel configured after the page was served). */
  const gen = "u_" + Array.from({ length: 16 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  try {
    const secure = typeof location !== "undefined" && location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `sz_uid=${gen}; path=/; max-age=${60 * 60 * 24 * 400}; SameSite=Lax${secure}`;
  } catch {}
  return gen;
}
export function getTrackingPhone(): string {
  try { return localStorage.getItem("sz_user_phone") || ""; } catch { return ""; }
}
export function setTrackingPhone(phone: string) {
  const p = String(phone || "").replace(/[^0-9]/g, "");
  if (!/^01[3-9]\d{8}$/.test(p)) return;
  try { localStorage.setItem("sz_user_phone", p); } catch {}
  enhancePixelMatch({ phone: p });
}
export function getTrackingEmail(): string {
  try { return localStorage.getItem("sz_user_email") || ""; } catch { return ""; }
}
export function setTrackingEmail(email: string) {
  const e = metaEmail(email);
  if (!e) return;
  try { localStorage.setItem("sz_user_email", e); } catch {}
  enhancePixelMatch({ email: e });
}
export function getTrackingName(): string {
  try { return localStorage.getItem("sz_user_name") || ""; } catch { return ""; }
}
export function setTrackingName(name: string) {
  const n = String(name || "").trim().slice(0, 120);
  if (n.length < 3 || !/[A-Za-z]/.test(n)) return;
  try { localStorage.setItem("sz_user_name", n); } catch {}
  enhancePixelMatch({ name: n });
}
/* Re-init the pixel with advanced matching data (safe to call any time —
   Meta merges it; the NEXT events get the enriched match keys). This is the ONE place
   that turns a known customer into matchable em/ph/fn/ln for the browser pixel, using
   the same normalised values the server sends to CAPI. */
export function enhancePixelMatch(input?: { phone?: string; email?: string; name?: string }) {
  try {
    const pixel = getCfg()?.integrations?.metaPixelId;
    const w = window as any;
    if (!pixel || !w.fbq) return;
    const phone = metaPhone(input?.phone || getTrackingPhone());
    const email = metaEmail(input?.email || getTrackingEmail());
    const { fn, ln } = metaPersonName(input?.name || getTrackingName());
    /* Nothing personal yet → the <head> snippet's init already carried external_id
       (the anonymous visitor id) + country for this page. A second init here would only
       risk a duplicate automatic PageView, so wait for real PII. */
    if (!phone && !email && !fn) return;
    const visitor = getVisitorId();
    /* Meta wants the full international number (8801…) and lowercase email/name; the
       browser hashes these itself, exactly like the server does for CAPI. */
    const am: Record<string, string> = { external_id: visitor, country: "bd", ph: phone || "", em: email || "" };
    if (fn) am.fn = fn;
    if (ln) am.ln = ln;
    for (const k of Object.keys(am)) if (!am[k]) delete am[k];
    // The same identities are set by several checkout effects. Avoid repeated init calls,
    // while allowing genuinely new match data to refresh advanced matching.
    const matchKey = pixel + ":" + [visitor, phone || "", email || "", fn || "", ln || ""].join(":");
    if (w.__szMetaMatchKey === matchKey) return;
    w.fbq("init", pixel, am);
    w.__szMetaMatchKey = matchKey;
  } catch {}
}
function getCookie(n: string): string | undefined {
  const m = document.cookie.match(new RegExp("(?:^|; )" + n + "=([^;]*)"));
  return m ? decodeURIComponent(m[1]) : undefined;
}
function getFbc(): string | undefined {
  const params = new URLSearchParams(location.search);
  const fbclid = params.get("fbclid");
  if (fbclid) {
    /* Keep the click id itself too: /api/track/event rebuilds an fbc from it when the
       pixel has not written _fbc yet (fbevents.js loads after window load, so an ad
       click that converts quickly often has no _fbc at all). */
    if (!getCookie("sz_fbclid")) document.cookie = `sz_fbclid=${encodeURIComponent(fbclid)};path=/;max-age=${60 * 60 * 24 * 90}`;
    if (!getCookie("sz_fbc")) {
      const fbc = `fb.1.${Date.now()}.${fbclid}`;
      document.cookie = `sz_fbc=${fbc};path=/;max-age=${60 * 60 * 24 * 90}`;
      return fbc;
    }
  }
  return getCookie("sz_fbc") || undefined;
}
export function captureAttribution(): any {
  try {
    /* First-touch campaign from an earlier page in this tab is kept when the current URL
       carries none: a shopper who clicked an ad on /products and then opens /checkout
       without parameters still sends the utm/fbclid that earned the visit. */
    let stored: any = {};
    try { stored = JSON.parse(sessionStorage.getItem("sz_attr") || "{}") || {}; } catch {}
    const p = new URLSearchParams(location.search);
    const attr: any = { ...stored };
    for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "fbclid"]) {
      if (p.get(k)) attr[k] = p.get(k);
    }
    if (document.referrer) attr.referrer = document.referrer;
    // Meta click/cookie IDs — needed server-side for CAPI attribution (webhook has no cookies)
    const ck = (n: string) => { const m = document.cookie.match(new RegExp("(?:^|; )" + n + "=([^;]*)")); return m ? decodeURIComponent(m[1]) : undefined; };
    const fbp = ck("_fbp"), fbc = ck("_fbc") || ck("sz_fbc");
    if (fbp) attr.fbp = fbp;
    if (fbc) attr.fbc = fbc;
    // Stable anonymous id: the server Purchase (sent from the checkout route, where no
    // browser cookie is available) uses it as external_id, so the order lands on the same
    // Meta profile as the AddToCart/InitiateCheckout events that led to it.
    attr.uid = getVisitorId();
    sessionStorage.setItem("sz_attr", JSON.stringify(attr));
    return attr;
  } catch { return {}; }
}
/* Load fbevents.js and init the pixel WITHOUT firing an event.
   The pixel used to be initialised inside trackEvent() only, so a visitor who never
   added to cart / searched / checked out never loaded it at all. */
export function ensurePixel(): boolean {
  if (typeof window === "undefined") return false;
  const pixel = getCfg()?.integrations?.metaPixelId;
  if (!pixel) return false;
  try {
    const w = window as any;
    w.fbq = w.fbq || function (...a: any[]) { (w.fbq.queue = w.fbq.queue || []).push(a); };
    /* The DOM element — not a mutable flag — is what makes this idempotent. Two effects
       can call ensurePixel() in the same tick (the global pageview tracker plus that
       page's own tracker on /checkout) and `w.fbq.loaded` was still false for both, so
       the pixel got two init() calls and every event was counted twice. */
    if (!document.getElementById("meta-pixel")) {
      const s = document.createElement("script"); s.id = "meta-pixel"; s.async = true; s.src = "https://connect.facebook.net/en_US/fbevents.js";
      document.head.appendChild(s);
    }
    /* init() makes fbevents fire the pixel's automatic PageView, so it must run exactly
       once per page. The base snippet in app/layout.tsx already calls it while parsing,
       but its own script tag is injected ~1.2s after window load — so this element check
       alone still let init() run a second time and inflate pageviews. */
    // The base snippet (or enhancePixelMatch below) owns the ONE init call for this
    // pixel; doing it twice here fired the pixel's automatic PageView twice.
    w.__szMetaPixelInit = true;
    /* Enrich the pixel with any identity we already cached (login / checkout / a past
       order). enhancePixelMatch() is a no-op when there is none, or once applied. */
    enhancePixelMatch();
    w.fbq.loaded = true;
    return true;
  } catch { return false; }
}

/* ---- TikTok Pixel (browser) ----
   The base snippet is server-rendered in app/layout.tsx: it defines the `ttq` stub, loads
   the SDK and fires the FIRST PageView. Client-side route changes do not reload the page,
   so those call trackTikTokPageView() explicitly — one pageview per navigation, and never
   a duplicate on first load. */
export function ensureTikTok(): boolean {
  if (typeof window === "undefined") return false;
  const pixel = getCfg()?.integrations?.tiktokPixelId;
  if (!pixel) return false;
  try {
    const w = window as any;
    /* Same stub the base snippet installs, so events fired before the SDK finishes loading
       are queued and replayed instead of lost. */
    w.ttq = w.ttq || [];
    if (!w.ttq.methods) {
      w.ttq.methods = ["page", "track", "identify", "instances", "debug", "on", "off", "once", "ready", "alias", "group", "enableCookie", "disableCookie"];
      w.ttq.setAndDefer = (o: any, n: string) => { o[n] = (...a: any[]) => { o.push([n, ...a]); }; };
      for (const m of w.ttq.methods) w.ttq.setAndDefer(w.ttq, m);
    }
    if (!document.getElementById("tiktok-pixel")) {
      const sc = document.createElement("script");
      sc.id = "tiktok-pixel";
      sc.async = true;
      sc.src = "https://analytics.tiktok.com/i18n/pixel/sdk.js?sdkid=" + encodeURIComponent(pixel);
      document.head.appendChild(sc);
      w.ttq.load(pixel);
    }
    return true;
  } catch { return false; }
}
export function trackTikTokPageView(): void {
  try {
    if (!ensureTikTok()) return;
    (window as any).ttq.page();
  } catch {}
}

/* Standard PageView, fired once per client-side route change by components/pageview.tsx.
   Goes to the browser pixel AND (via /api/track/event) to the shop's own analytics. */
export function trackPageView(path?: string, extra?: Record<string, any>): string {
  try { ensurePixel(); } catch {}
  // TikTok's base snippet does not see client-side navigations on its own.
  try { trackTikTokPageView(); } catch {}
  const p = path || (typeof location !== "undefined" ? location.pathname + location.search : undefined);
  return trackEvent("PageView", { ...(p ? { path: p } : {}), ...(extra || {}) });
}

/* Our events carry Meta-shaped data ({value, currency, contents:[{id, quantity, item_price}]}).
   TikTok wants content_id / price / quantity. */
export function tiktokProperties(data?: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  if (!data) return out;
  if (typeof data.value === "number") out.value = data.value;
  if (data.currency) out.currency = data.currency;
  if (data.content_type) out.content_type = data.content_type;
  if (data.content_id) out.content_id = data.content_id;
  if (data.content_name) out.content_name = data.content_name;
  if (data.query) out.query = data.query;
  if (Array.isArray(data.contents)) {
    out.contents = data.contents.map((c: any) => ({
      content_id: c?.id ?? c?.content_id,
      content_type: c?.content_type || data.content_type || "product",
      price: c?.item_price ?? c?.price,
      quantity: c?.quantity ?? 1,
    }));
    if (!out.value) {
      const sum = out.contents.reduce((a: number, c: any) => a + Number(c.price || 0) * Number(c.quantity || 1), 0);
      if (sum) out.value = sum;
    }
  }
  if (data.num_items) out.quantity = data.num_items;
  return out;
}

export function trackEvent(name: string, data?: Record<string, any>, opts?: { eventId?: string; metaEventId?: string; skipMeta?: boolean }): string {
  const eventId = opts?.eventId || genEventId();
  const cfg = getCfg();
  const pixel = cfg?.integrations?.metaPixelId;
  const tiktok = cfg?.integrations?.tiktokPixelId;
  const ga4 = cfg?.integrations?.ga4Id;
  const value = data?.value;
  const currency = data?.currency || "BDT";
  try {
    // Meta Pixel (browser) — ensurePixel() loads + inits only once per page
    const w = window as any;
    if (!opts?.skipMeta && pixel && ensurePixel()) {
      const std = ["PageView", "ViewContent", "Search", "AddToCart", "InitiateCheckout", "AddPaymentInfo", "Purchase", "Lead", "CompleteRegistration"];
      const metaName = std.includes(name) ? name : "Custom" + name.replace(/\s/g, "");
      w.fbq("track", metaName, data || {}, { eventID: opts?.metaEventId || eventId });
    }
    // GA4
    if (ga4) {
      w.dataLayer = w.dataLayer || [];
      if (!w.gtag) { w.gtag = function (...a: any[]) { w.dataLayer.push(a); }; }
      if (!document.getElementById("ga4-script")) {
        const s = document.createElement("script"); s.id = "ga4-script"; s.async = true;
        s.src = `https://www.googletagmanager.com/gtag/js?id=${ga4}`; document.head.appendChild(s);
        w.dataLayer.push(["js", new Date()]);
        w.dataLayer.push(["config", ga4]);
      }
      const gaMap: Record<string, string> = { ViewContent: "view_item", AddToCart: "add_to_cart", InitiateCheckout: "begin_checkout", Purchase: "purchase", Search: "search" };
      w.gtag("event", gaMap[name] || name.toLowerCase(), { currency, value, items: data?.contents, event_id: eventId });
    }
    // TikTok Pixel — PageView is sent by the base snippet / trackTikTokPageView(), so it is
    // deliberately absent here. "Purchase" is TikTok's current name for the sale event
    // (CompletePayment was renamed in 2025 and is only kept for legacy senders).
    if (tiktok && name !== "PageView") {
      if (ensureTikTok()) {
        const ttMap: Record<string, string> = { ViewContent: "ViewContent", AddToCart: "AddToCart", InitiateCheckout: "InitiateCheckout", AddPaymentInfo: "AddPaymentInfo", Purchase: "Purchase", Search: "Search", Lead: "Lead" };
        const ttName = ttMap[name];
        if (ttName) w.ttq.track(ttName, tiktokProperties(data), { event_id: eventId });
      }
    }
    // GTM dataLayer
    w.dataLayer = w.dataLayer || [];
    // Keep event_id unchanged for existing TikTok/GA consumers. A GTM Meta tag
    // must explicitly use meta_event_id for Purchase to match the direct pixel.
    w.dataLayer.push({ event: name, ecommerce: data, event_id: eventId,
      ...(name === "Purchase" ? { meta_event_id: opts?.skipMeta ? null : opts?.metaEventId || eventId, meta_purchase_suppressed: !!opts?.skipMeta } : {}) });
  } catch {}
  // Server log + CAPI forward (dedup via same eventId)
  try {
    fetch("/api/track/event", {
      method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
      body: JSON.stringify({
        name, eventId, metaEventId: opts?.metaEventId || undefined, url: safeTrackingUrl(location.href), data,
        fbp: getCookie("_fbp"), fbc: getFbc(), fbclid: getCookie("sz_fbclid"),
        uid: getVisitorId(), phone: getTrackingPhone() || undefined,
        email: getTrackingEmail() || undefined, fullName: getTrackingName() || undefined,
      }),
    }).catch(() => {});
  } catch {}
  return eventId;
}

/* ============ Cart (localStorage, guest-friendly) ============ */
export type CartLine = { key: string; productId: number; variantId?: number; slug: string; title: string; image?: string; price: number; qty: number; size?: string; color?: string; stock: number; sizes?: string[]; preorder?: boolean; comboOffers?: unknown; comboEligible?: boolean; freeGift?: boolean; outsideDeliveryFee?: number | null };
const CART_KEY = "sz_cart_v1";

/* Memory-first cart store: module-level state survives client-side navigation
   (React providers remount per page), localStorage is used as a persistent
   backup when the browser allows it (blocked in some embedded previews). */
let memoryCart: CartLine[] | null = null;
function loadCart(): CartLine[] {
  if (memoryCart) return memoryCart;
  try {
    const parsed = JSON.parse(localStorage.getItem(CART_KEY) || "[]");
    // corrupted / non-array storage (old schema, manual edit, quota glitch) → safe reset
    memoryCart = Array.isArray(parsed) ? parsed.filter((l) => l && typeof l === "object" && l.productId) : [];
  } catch { memoryCart = []; }
  return memoryCart!;
}
function saveCart(c: CartLine[]) {
  memoryCart = c;
  try { localStorage.setItem(CART_KEY, JSON.stringify(c)); } catch {}
}

type CartCtx = { lines: CartLine[]; count: number; subtotal: number; comboSavings: number; effectiveSubtotal: number; ready: boolean; add: (l: Omit<CartLine, "key">, qty?: number) => void; setQty: (key: string, qty: number) => void; updateLine: (key: string, patch: Partial<CartLine>) => void; remove: (key: string) => void; clear: () => void; replace: (lines: CartLine[]) => void; };
const EMPTY_CTX: CartCtx = { lines: [], count: 0, subtotal: 0, comboSavings: 0, effectiveSubtotal: 0, ready: false, add: () => {}, setQty: () => {}, updateLine: () => {}, remove: () => {}, clear: () => {}, replace: () => {} };
const Ctx = createContext<CartCtx>(EMPTY_CTX);
export function useCart() { return useContext(Ctx); }

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [lines, setLines] = useState<CartLine[]>([]);
  const [ready, setReady] = useState(false);
  useEffect(() => { setLines(loadCart()); setReady(true);
    const h = () => setLines(loadCart());
    window.addEventListener("sz_cart_changed", h); return () => window.removeEventListener("sz_cart_changed", h);
  }, []);
  const commit = useCallback((c: CartLine[]) => {
    const stored = c.map((l) => ({ ...l }));
    memoryCart = stored;
    try { localStorage.setItem(CART_KEY, JSON.stringify(stored)); } catch {}
    // brand-new objects for React → guaranteed re-render on every qty/size change
    setLines(stored.map((l) => ({ ...l })));
    window.dispatchEvent(new Event("sz_cart_changed"));
  }, []);
  const add: CartCtx["add"] = (l, qty = 1) => {
    const c = [...loadCart()];
    const key = `${l.productId}:${l.variantId || 0}`;
    const ex = c.find((x) => x.key === key);
    const maxStock = l.stock ?? 99;
    if (ex) ex.qty = Math.min(ex.qty + qty, maxStock); else c.push({ ...l, key, qty: Math.min(qty, maxStock) });
    commit(c);
    trackEvent("AddToCart", { value: l.price * qty, currency: "BDT", content_ids: [String(l.productId)], content_type: "product", contents: [{ id: String(l.productId), quantity: qty, item_price: l.price }] });
  };
  const setQty: CartCtx["setQty"] = (key, qty) => {
    commit(loadCart().map((l) => l.key === key
      ? { ...l, qty: Math.max(1, Math.min(qty, l.stock || 99)) }
      : l));
  };
  const updateLine: CartCtx["updateLine"] = (key, patch) => {
    commit(updateCartLine(loadCart(), key, patch));
  };
  const remove: CartCtx["remove"] = (key) => commit(loadCart().filter((x) => x.key !== key));
  const clear = () => commit([]);
  const replace = (items: CartLine[]) => commit(items.map(l => ({ ...l, key: `${l.productId}:${l.variantId || 0}` })));
  const count = lines.reduce((s, l) => s + l.qty, 0);
  const subtotal = lines.reduce((s, l) => s + l.qty * l.price, 0);
  const { subtotal: effSub, savings: comboSavings } = cartComboQuote(lines, undefined, getCfg()?.combo?.deptTiers);
  const effectiveSubtotal = lines.length ? effSub : 0;
  return <Ctx.Provider value={{ lines, count, subtotal, comboSavings, effectiveSubtotal, ready, add, setQty, updateLine, remove, clear, replace }}>{children}</Ctx.Provider>;
}

/* ============ Toast ============ */
export function toast(msg: string) {
  const t = document.createElement("div");
  t.className = "toast"; t.textContent = msg;
  document.body.appendChild(t);
  /* `.out` class dei transition-er jonno — age animation chilo, exit chilo na,
     tai toast hatath uye jeto (CSS e @starting-style + `.out` dekhun). */
  setTimeout(() => t.classList.add("out"), 2150);
  setTimeout(() => t.remove(), 2600);
}

/* Rich "added to cart" confirmation — shows WHICH item (thumb + title) and WHICH
   size/colour/qty was picked, plus a View cart link. Same enter/exit as .toast. */
export function cartToast(item: { title: string; image?: string; size?: string; color?: string; qty: number }) {
  const t = document.createElement("div");
  t.className = "toast toast-cart";
  const src = item.image ? (imgSrc(item.image, 200) || item.image) : "";
  const meta = [item.size ? `Size ${item.size}` : "", item.color || "", `Qty ${item.qty}`].filter(Boolean).join(" · ");
  t.innerHTML = `
    ${src ? `<img class="toast-cart-img" alt="" />` : `<span class="toast-cart-img toast-cart-noimg" aria-hidden="true">S</span>`}
    <span class="toast-cart-body">
      <b>Added to cart ✓</b>
      <span class="toast-cart-title"></span>
      <span class="toast-cart-meta"></span>
    </span>
    <a class="toast-cart-link" href="/cart">View cart</a>`;
  /* user/admin-controlled strings (title, size, colour, image URL) go in via textContent/
     setAttribute — never interpolated into innerHTML, so no markup injection is possible */
  const img = t.querySelector<HTMLImageElement>(".toast-cart-img");
  if (img && src) img.src = src;
  t.querySelector(".toast-cart-title")!.textContent = item.title;
  t.querySelector(".toast-cart-meta")!.textContent = meta;
  document.body.appendChild(t);
  setTimeout(() => t.classList.add("out"), 2600);
  setTimeout(() => t.remove(), 3100);
}
