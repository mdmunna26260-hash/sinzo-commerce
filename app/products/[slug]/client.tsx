"use client";
import { useOpenCartDrawer } from "@/components/cart-drawer";
import SizeRecommender from "@/components/size-recommender";
import { galleryClickBlockedUntil, shouldBlockGalleryClick } from "@/lib/gallery-tap";
import PdpWaitlist from "@/components/pdp-waitlist";
import EstimatedDelivery from "@/components/estimated-delivery";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { getCfg, useCart, trackEvent, toast } from "@/components/store";
import { imgSrc, imgSrcSet, PDP_WIDTHS, PDP_SIZES, PDP_SRC_WIDTH, THUMB_WIDTHS } from "@/components/parts";
import { warmImage, warmWhenIdle } from "@/components/img-warm";
import { trackRecentlyViewed } from "@/components/recently-viewed";
import MobileGallery from "@/components/mobile-gallery";
import { deptProgress, normalizeComboOffers } from "@/lib/combo";
import { defaultPackSlots, isVariantAvailable, packOptions, packPayTotal, packPlan, variantLabel, type PackOption } from "@/lib/packs";
import { notifyHeroMounted } from "@/components/view-transition";
// LiveWatching import removed — live views OFF per user request
import SoldCount from "@/components/sold-count";
import { normAlpha, ALPHA_ORDER } from "@/lib/size-rec";
import { colorThumbnailLimit, colorThumbnailVisibility } from "@/lib/color-thumbnails";

type V = { id: number; size: string | null; color: string | null; stock: number; price: number | null; image?: string | null };
type P = {
  id: number; title: string; slug: string; price: number; comparePrice: number | null;
  shortDesc?: string | null; description?: string | null; sku?: string | null;
  stock: number; lowStock: number; images: { url: string; alt: string }[];
  variants: V[]; categoryName?: string; categorySlug?: string; colorName?: string | null; colorImage?: string | null;
  comboOffers?: string | null; comboEligible?: boolean;
};


type ColorFamilyItem = { id: number; slug: string; colorName: string | null; colorImage: string | null; warmImages?: string[] };

function Countdown({ ends }: { ends: string }) {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    const end = new Date(ends).getTime();
    const tick = () => {
      const d = end - Date.now();
      setLeft(d > 0 ? d : 0);
    };
    tick();
    const iv = setInterval(tick, 1000);
    return () => clearInterval(iv);
  }, [ends]);
  if (left == null || left <= 0) return null;
  const h = Math.floor(left / 3600000);
  const m = Math.floor((left % 3600000) / 60000);
  const s = Math.floor((left % 60000) / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const unit = (v: number, l: string) => (
    <span style={{ textAlign: "center" }}>
      <b style={{ display: "block", fontSize: 16, fontVariantNumeric: "tabular-nums", minWidth: 30 }}>{pad(v)}</b>
      <i style={{ fontStyle: "normal", fontSize: 9, letterSpacing: ".1em", color: "var(--muted)" }}>{l}</i>
    </span>
  );
  return (
    <div className="flash-box">
      <span className="flash-box-label">Sale ends</span>
      <span style={{ display: "inline-flex", gap: 6 }}>
        {unit(h, "HRS")}{unit(m, "MIN")}{unit(s, "SEC")}
      </span>
    </div>
  );
}

export default function ProductPageClient({ product, sizeChartHtml, sizeChartImage, soldCount, saleEnds, preorder = false, preorderDate = null, soldMode = "fixed", colorFamily = [], policies }: { product: P; sizeChartHtml: string | null; sizeChartImage: string | null; soldCount?: number | null; saleEnds?: string | null; preorder?: boolean; preorderDate?: string | null; soldMode?: string | null; colorFamily?: ColorFamilyItem[]; policies?: { inside?: string; outside?: string; freeAt?: number; codLabel?: string } }) {
  const { add } = useCart();
  const router = useRouter();
  const N = product.images.length;

  // Keep at most two visible rows by default, based on the actual available width.
  // Hidden colors are not rendered until requested, so they cannot receive keyboard focus.
  const colorRowRef = useRef<HTMLDivElement>(null);
  const [colorLimit, setColorLimit] = useState<number | null>(null);
  const [showAllColors, setShowAllColors] = useState(false);
  useLayoutEffect(() => { setShowAllColors(false); }, [product.id]);
  useLayoutEffect(() => {
    const row = colorRowRef.current;
    if (!row) { setColorLimit(null); return; }
    const measure = () => {
      const style = getComputedStyle(row);
      const padding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      if (row.clientWidth > 0) setColorLimit(colorThumbnailLimit(row.clientWidth - padding, parseFloat(style.columnGap) || 0));
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(row);
    window.addEventListener("resize", measure);
    return () => { observer?.disconnect(); window.removeEventListener("resize", measure); };
  }, [colorFamily.length, product.id]);
  const colorVisibility = colorThumbnailVisibility(colorFamily.length + 1, colorLimit, showAllColors);
  const hiddenColorCount = colorVisibility.hidden;
  const visibleColorFamily = colorFamily.slice(0, Math.max(0, colorVisibility.visible - 1));

  // card → product morph: tell the pending view transition the hero is on screen
  // (components/view-transition.ts). Layout effect = before the browser's next frame.
  useLayoutEffect(() => { notifyHeroMounted(); }, []);

  // ---------- gallery state ----------
  const [img, setImg] = useState(0);

  const thumbsRef = useRef<HTMLDivElement>(null);
  const [lightbox, setLightbox] = useState(false);
  const [lbIdx, setLbIdx] = useState(0);
  const [lbZoom, setLbZoom] = useState(false);
  const [hoverZoom, setHoverZoom] = useState(false);
  const touch = useRef<{ x: number; y: number } | null>(null);


  /* ---------- mobile swipe-to-slide on main gallery image ----------
     Finger tracks 1:1 (translate3d), axis-locked so vertical scroll works.
     Release: momentum decides slide to next/prev; short drag springs back.
     Slide-out → swap → slide-in from opposite side (260ms, premium easing). */
  const mainRef = useRef<HTMLDivElement>(null);
  const blockMainClickUntil = useRef(0);
  const swipe = useRef({ x0: 0, y0: 0, dx: 0, locked: false as false | "x" | "y", t0: 0 });

  const onMainTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    blockMainClickUntil.current = 0;
    swipe.current = { x0: t.clientX, y0: t.clientY, dx: 0, locked: false, t0: Date.now() };
  };

  const onMainTouchMove = (e: React.TouchEvent) => {
    const sw = swipe.current;
    if (!sw.t0) return;
    const t = e.touches[0];
    const dx = t.clientX - sw.x0;
    const dy = t.clientY - sw.y0;
    if (!sw.locked) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      sw.locked = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
      if (sw.locked === "x") {
        const el = mainRef.current;
        if (el) el.style.transition = "none";
      }
    }
    if (sw.locked !== "x" || N < 2) return;
    sw.dx = dx;
    // rubber-band at first/last
    let off = dx;
    if ((img === 0 && dx > 0) || (img === N - 1 && dx < 0)) off = dx * 0.35;
    const el = mainRef.current;
    if (el) el.style.transform = `translate3d(${off}px,0,0)`;
  };

  const onMainTouchEnd = (e: React.TouchEvent) => {
    const sw = swipe.current;
    if (!sw.t0) return;
    const cancelled = e.type === "touchcancel";
    blockMainClickUntil.current = galleryClickBlockedUntil(!!sw.locked, cancelled, Date.now());
    const el = mainRef.current;
    const dt = Math.max(1, Date.now() - sw.t0);
    const vel = sw.dx / dt;
    let dir = 0;
    if (!cancelled && sw.locked === "x") {
      if (sw.dx < -55 || vel < -0.5) dir = 1;        // next
      else if (sw.dx > 55 || vel > 0.5) dir = -1;    // prev
    }
    swipe.current = { x0: 0, y0: 0, dx: 0, locked: false, t0: 0 };
    if (dir !== 0 && img + dir >= 0 && img + dir < N) {
      const target = img + dir;
      // preload target before slide → no white flash
      warmImage(product.images[target]?.url);
      setImg(target);
      // slide container from edge into place (280ms, no opacity change = no flash)
      if (el) {
        el.style.transition = "none";
        el.style.transform = `translate3d(${dir * 40}%,0,0)`;
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            if (!mainRef.current) return;
            mainRef.current.style.transition = "transform 300ms cubic-bezier(.22,.61,.36,1)";
            mainRef.current.style.transform = "translate3d(0,0,0)";
          });
        });
      }
    } else if (el && sw.locked === "x") {
      // spring back to current
      el.style.transition = "transform 260ms cubic-bezier(.22,.61,.36,1)";
      el.style.transform = "translate3d(0,0,0)";
    }
  };

  /* Instant swap, no fade-gate: the <img> element keeps displaying the previous
     bitmap while the new src downloads (browser-native behaviour), so tapping a
     thumbnail NEVER shows a blank box — the new photo appears the moment it's
     decoded. warmImage() races the exact variant into cache ahead of the swap. */
  const goTo = (i: number) => {
    const n = ((i % N) + N) % N;
    if (n === img) return;
    warmImage(product.images[n]?.url);
    setImg(n);
  };
  // keep the active thumbnail inside the scrollable rail (10+ images → rail scrolls)
  useEffect(() => {
    const rail = thumbsRef.current;
    const el = rail?.children[img] as HTMLElement | undefined;
    if (!rail || !el) return;
    if (rail.scrollHeight <= rail.clientHeight + 4) return; // nothing to scroll
    rail.scrollTo({ top: el.offsetTop - rail.clientHeight / 2 + el.clientHeight / 2, behavior: "smooth" });
  }, [img]);
  const next = () => goTo(img + 1);
  const prev = () => goTo(img - 1);

  const onTouchStart = (e: React.TouchEvent) => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; };
  const onTouchEnd = (e: React.TouchEvent, isLb = false) => {
    if (!touch.current) return;
    const dx = e.changedTouches[0].clientX - touch.current.x;
    const dy = e.changedTouches[0].clientY - touch.current.y;
    touch.current = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) {
      if (isLb) setLbIdx(((lbIdx + (dx < 0 ? 1 : -1)) % N + N) % N); else (dx < 0 ? next : prev)();
    }
  };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!lightbox) return;
      if (e.key === "Escape") setLightbox(false);
      if (e.key === "ArrowRight") setLbIdx(((lbIdx + 1) % N + N) % N);
      if (e.key === "ArrowLeft") setLbIdx(((lbIdx - 1) % N + N) % N);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [lightbox, lbIdx, N]);

  // ---------- variant / buy state (existing logic) ----------
  const initialVariant = product.variants.find((v) => preorder || (product.stock > 0 && v.stock > 0)) || product.variants[0];
  const [size, setSize] = useState<string | null>(initialVariant?.size || null);
  const [color, setColor] = useState<string | null>(initialVariant?.color || null);
  const [qty, setQty] = useState(1);
  // multi-pack: the combo tier the shopper is filling ("3-pack"), and one variant per slot
  const [packQty, setPackQty] = useState(1);
  const [slots, setSlots] = useState<(number | null)[]>([]);
  const [chart, setChart] = useState(false);
  const [sizeGuide, setSizeGuide] = useState(false);
  const [buying, setBuying] = useState(false);
  const [adding, setAdding] = useState(false);
  const openCart = useOpenCartDrawer();

  // Only show the mobile shortcut after the real purchase button has scrolled
  // above the viewport, not while the visitor is still viewing the gallery.
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const [pastAddButton, setPastAddButton] = useState(false);
  useEffect(() => {
    const button = addButtonRef.current;
    if (!button) return;
    const update = () => setPastAddButton(button.getBoundingClientRect().bottom <= 0);
    update();
    if (typeof IntersectionObserver !== "undefined") {
      const observer = new IntersectionObserver(update, { threshold: 0 });
      observer.observe(button);
      return () => observer.disconnect();
    }
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => { window.removeEventListener("scroll", update); window.removeEventListener("resize", update); };
  }, [product.id]);
  const showStickyAdd = pastAddButton && !chart && !lightbox && !sizeGuide;
  useEffect(() => {
    document.body.classList.toggle("pdp-sticky-visible", showStickyAdd);
    return () => document.body.classList.remove("pdp-sticky-visible");
  }, [showStickyAdd]);

  // size sequence maintained: numbers ascending first (28, 30, …40), then letter sizes (S→XL)
  const sizes = Array.from(new Set(product.variants.map((v) => v.size).filter(Boolean))) as string[];
  const sizeOrder = ALPHA_ORDER;
  sizes.sort((a, b) => {
    const na = Number(a), nb = Number(b);
    if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
    if (!Number.isNaN(na)) return -1;
    if (!Number.isNaN(nb)) return 1;
    return sizeOrder.indexOf(normAlpha(a)) - sizeOrder.indexOf(normAlpha(b));
  });
  const colors = Array.from(new Set(product.variants.map((v) => v.color).filter(Boolean))) as string[];

  // Per-size availability for the selected color; out-of-stock sizes stay disabled.
  const sizeStock: Record<string, number> = {};
  for (const s of sizes) {
    const matching = product.variants.filter((v) => v.size === s && (!color || v.color === color));
    sizeStock[s] = preorder ? (matching.length ? 99 : 0) : Math.min(product.stock, Math.max(0, ...matching.map((v) => v.stock)));
  }

  /* Linked color variants: if the selected color has a linked image, jump the
     gallery to it (prepended at position 0 of the gallery data below). */
  const colorImageMap = (() => {
    const m = new Map<string, string>();
    for (const v of product.variants) {
      if (v.color && v.image && !m.has(v.color.toLowerCase())) m.set(v.color.toLowerCase(), v.image);
    }
    return m;
  })();
  const showColorImage = (c: string) => {
    const url = colorImageMap.get(c.toLowerCase());
    if (url) {
      const i = product.images.findIndex((im) => im.url === url);
      if (i >= 0) { warmImage(product.images[i]?.url); setImg(i); }
    }
  };

  const matchesSelection = (v: V) => (!size || v.size === size) && (!color || v.color === color);
  const activeVariant = product.variants.find((v) => matchesSelection(v) && (preorder || v.stock > 0)) || product.variants.find(matchesSelection) || null;
  const avail = activeVariant ? Math.min(activeVariant.stock, product.stock) : product.variants.length ? 0 : product.stock;
  const price = activeVariant?.price ?? product.price;
  const off = product.comparePrice && product.comparePrice > price ? Math.round((1 - price / product.comparePrice) * 100) : 0;
  // quantity combo tiers ("2 ta 1600, 3 ta 2300") shown as chips under the price
  const comboTiers = (product.comboEligible ? normalizeComboOffers(product.comboOffers) : []).map((t) => ({
    ...t, save: Math.round((t.qty * product.price - t.total) * 100) / 100,
  })).filter((t) => t.save > 0);
  // live hint: selected qty vs next reachable tier — "ar 1 ta kinle ৳200 save"
  const comboHint = (() => {
    if (!comboTiers.length) return null;
    const active = comboTiers.find((t) => qty >= t.qty);
    if (active) return { done: true, text: `${qty} ta kinle ৳${active.save.toLocaleString("en-IN")} save hocche` };
    const next = comboTiers[0];
    return { done: false, text: `Ar ${next.qty - qty} ta kinle ৳${next.save.toLocaleString("en-IN")} save hobe` };
  })();

  /* ---- multi-pack ("1-pack / 3-pack") ------------------------------------------------
     The tiers above are priced by lib/combo.ts and re-priced by the server at checkout; this
     block is the SELECTION half — one slot per unit, each slot a colour/size variant, added in
     one tap. `packPayTotal` mirrors what the cart will charge (min of variant sum and tier
     total), so the button can never promise a price checkout will not honour. */
  const packs = packOptions(product.price, product.comboEligible ? product.comboOffers : null);
  const pack: PackOption = packs.find((option) => option.qty === packQty) || packs[0] || { qty: 1, total: price, unit: price, save: 0, label: "1-pack" };
  const slotIds = pack.qty > 1 ? slots : [];
  const plan = pack.qty > 1 ? packPlan(slotIds, pack, product.variants, { preorder, productStock: product.stock }) : null;
  const packPay = packPayTotal(slotIds, pack, product.variants, product.price);
  const payNow = pack.qty > 1 ? packPay.pay : price * qty;
  const choosePack = (option: PackOption) => {
    setPackQty(option.qty);
    setQty(1);
    setSlots(option.qty > 1 ? defaultPackSlots(option.qty, product.variants, activeVariant?.id ?? null, preorder) : []);
  };
  /* Cross-product offer ("any 2 items → ৳200 off"): the tiers live in Settings → Combo, apply to
     every combo-department product, and are charged by buildCheckoutItems. Reading them here is
     what turns a rule nobody sees into a reason to add one more item. */
  const [deptTiers, setDeptTiers] = useState<{ qty: number; discount: number }[]>([]);
  useEffect(() => {
    const cfg = getCfg();
    const tiers = cfg?.combo?.enabled === false ? [] : cfg?.combo?.deptTiers;
    setDeptTiers(Array.isArray(tiers) ? tiers : []);
  }, []);
  const setSlot = (index: number, variantId: number) =>
    setSlots((current) => {
      const next = Array.from({ length: pack.qty }, (_, i) => current[i] ?? null);
      next[index] = variantId;
      return next;
    });
  // free-gift progress: cart er eligible subtotal + ei product er price vs lowest tier
  const { lines } = useCart();
  const deptUnits = lines.reduce((sum: number, l: any) => sum + (l.comboEligible ? l.qty || 1 : 0), 0);
  const dept = deptProgress(deptUnits, deptTiers);
  const [giftRule, setGiftRule] = useState<any>(null);
  useEffect(() => { fetch("/api/gift-rule").then((r) => r.json()).then(setGiftRule).catch(() => {}); }, []);
  const giftProgress = (() => {
    if (!giftRule?.enabled || !giftRule.tiers?.length) return null;
    const excl = new Set<number>(giftRule.excludeProductIds || []);
    if (excl.has(product.id)) return null;
    // cart-ONLY subtotal — identical to cart/checkout/server, so the PDP bar can never
    // disagree with the cart banner. (Adding the viewed product's price made it show
    // "unlocked" while the cart itself was below the threshold.)
    const cartEligible = lines.reduce((s: number, l: any) => s + (l.freeGift || excl.has(l.productId) ? 0 : (l.qty || 1) * l.price), 0);
    const tier = giftRule.tiers[0];
    const pct = Math.min(100, Math.round((cartEligible / tier.amount) * 100));
    const remaining = Math.max(0, Math.ceil(tier.amount - cartEligible));
    return { pct, remaining, amount: tier.amount, unlocked: cartEligible >= tier.amount, freeQty: tier.freeQty };
  })();
  /* Free-delivery nudge for the pack: the threshold is the shop's own `freeAt`, and the cart's
     current value is measured the same way checkout measures it — so "ei pack e free delivery"
     is only shown when adding this pack actually crosses the line. */
  const freeNote = (() => {
    const threshold = Number(policies?.freeAt || 0);
    if (!(threshold > 0) || payNow <= 0) return null;
    const inCart = lines.reduce((sum: number, l: any) => sum + (l.qty || 1) * l.price, 0);
    const need = threshold - inCart;
    if (need <= 0) return { free: true, text: "Free delivery ✓" };
    if (payNow >= need) return { free: true, text: "Ei pack e free delivery ✓" };
    return { free: false, text: `Ar ৳${Math.ceil(need - payNow).toLocaleString("en-IN")} lagbe free delivery er jonno` };
  })();
  const preDateStr = preorderDate ? new Date(preorderDate).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "soon";

  useEffect(() => {
    window.scrollTo(0, 0);
    trackRecentlyViewed({ id: product.id, slug: product.slug, title: product.title, image: product.images[0]?.url, price: product.price });
  }, [product.id]);

  // Idle-warm the rest of the gallery ~1.5s after load → swiping photos is instant
  useEffect(() => {
    const t = setTimeout(() => { for (const im of product.images) warmImage(im.url, { idle: true }); }, 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product.id]);

  /* Linked color family: idle-warm each sibling color's images + prefetch its
     PDP route, staggered (~0.8s apart, after the page settles). Clicking a
     color thumbnail then opens an already-cached page instantly. */
  useEffect(() => {
    if (!colorFamily.length) return;
    const timers: any[] = [];
    colorFamily.forEach((c, i) => {
      timers.push(setTimeout(() => {
        try { router.prefetch("/products/" + c.slug); } catch {}
        for (const im of c.warmImages || []) warmWhenIdle(im, 100);
        warmWhenIdle(c.colorImage, 100);
      }, 2500 + i * 800));
    });
    return () => timers.forEach(clearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colorFamily.length]);

  useEffect(() => {
    trackEvent("ViewContent", {
      value: price, currency: "BDT", content_name: product.title,
      content_ids: [String(product.id)], content_type: "product",
      contents: [{ id: String(product.id), quantity: 1, item_price: price }],
    }, { eventId: "vc_" + product.id + "_" + Date.now().toString(36) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product.id]);

  const line = () => ({
    productId: product.id, variantId: activeVariant?.id, slug: product.slug, title: product.title,
    image: product.images[0]?.url, price, qty, size: size || undefined, color: color || undefined, stock: avail || 99,
    preorder: !!preorder, comboOffers: product.comboOffers ?? null, comboEligible: !!product.comboEligible,
    outsideDeliveryFee: (product as any).outsideDeliveryFee ?? null,
  });
  // one cart line for one pack slot — same shape as line(), but the variant decides price/size/color
  const lineFor = (variantId: number | null) => {
    const variant = product.variants.find((v) => v.id === variantId) || null;
    if (!variant) return { ...line(), qty: 1 };
    return {
      productId: product.id, variantId: variant.id, slug: product.slug, title: product.title,
      image: product.images[0]?.url, price: variant.price ?? product.price, qty: 1,
      size: variant.size || undefined, color: variant.color || undefined,
      stock: Math.min(variant.stock, product.stock) || 99,
      preorder: !!preorder, comboOffers: product.comboOffers ?? null, comboEligible: !!product.comboEligible,
      outsideDeliveryFee: (product as any).outsideDeliveryFee ?? null,
    };
  };
  // a multi-pack is N lines (the cart merges identical variants) — all or nothing
  const addPack = () => {
    if (!plan) return false;
    if (!plan.ok) { toast(plan.reason || "Pack er item gulo select korun"); return false; }
    for (const entry of plan.lines) add(lineFor(entry.variantId), entry.qty);
    return true;
  };
  const addLine = () => {
    if (adding || buying) return; // no duplicate adds
    setAdding(true);
    if (pack.qty > 1) {
      if (!addPack()) { setAdding(false); return; }
    } else {
      add(line(), qty);
    }
    openCart?.();
    setTimeout(() => setAdding(false), 450); // brief confirmation state
  };
  // Mobile swipe gallery — enabled on ALL deployments (Vercel + VPS), 2026-09-10

  const buyNow = () => {
    if (buying || adding) return;
    if (pack.qty > 1) {
      if (!addPack()) return;
      setBuying(true);
      router.push("/checkout");
      return;
    }
    setBuying(true);
    add(line(), qty);
    router.push("/checkout");
  };

  const mainSrc: string | undefined = (product.images[img] || product.images[0])?.url;

  return (
    <>
      <div className="pdp">
        {/* ---------------- GALLERY ---------------- */}
        <div className="pdp-gallery">
          {/* MOBILE: swipeable gallery — all deployments (Vercel + VPS) */}
          <div className="pdp-gallery-mobile mobile-only">
            <MobileGallery images={product.images} title={product.title} active={img} onIndexChange={setImg} colorLabel={color || product.colorName}
              onOpenOriginal={(i) => { setLbIdx(i); setLbZoom(false); setLightbox(true); }} />
            {avail <= 0 && !preorder && <div className="soldout-overlay"><span>Sold Out</span></div>}
          </div>

          {/* DESKTOP: classic gallery — main image + hover zoom + thumbnail rail */}
          <div className="pdp-gallery-desktop hide-on-mobile">
          <div
            ref={mainRef}
            className={"pdp-main-img" + (N <= 1 ? " single" : "")}
            data-vt-hero
            role={mainSrc ? "button" : undefined}
            tabIndex={mainSrc ? 0 : undefined}
            aria-label={mainSrc ? `Expand ${product.title} image` : undefined}
            onClick={() => { if (mainSrc && !shouldBlockGalleryClick(blockMainClickUntil.current, Date.now())) { setLbIdx(img); setLbZoom(false); setLightbox(true); } }}
            onKeyDown={(e) => { if (mainSrc && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setLbIdx(img); setLbZoom(false); setLightbox(true); } }}
            onTouchStart={onMainTouchStart}
            onTouchMove={onMainTouchMove}
            onTouchEnd={onMainTouchEnd}
            onTouchCancel={onMainTouchEnd}
          >
            {mainSrc ? (
              <img
                src={imgSrc(mainSrc, PDP_SRC_WIDTH) || mainSrc}
                srcSet={imgSrcSet(mainSrc, PDP_WIDTHS)}
                sizes={PDP_SIZES}
                alt={product.images[img]?.alt || product.title}
                className={"pdp-img" + (hoverZoom ? " hz" : "")}
                fetchPriority="high"
                onError={(e) => { (e.currentTarget as HTMLImageElement).style.opacity = "0"; }}
                style={hoverZoom ? { transformOrigin: "50% 50%" } : undefined}
                onMouseEnter={() => { if (window.matchMedia("(hover: hover)").matches) setHoverZoom(true); }}
                onMouseLeave={() => { setHoverZoom(false); }}
                onMouseMove={(e) => {
                  // write transform-origin straight to the DOM node — no re-render on every mousemove
                  const r = e.currentTarget.getBoundingClientRect();
                  e.currentTarget.style.transformOrigin = `${((e.clientX - r.left) / r.width) * 100}% ${((e.clientY - r.top) / r.height) * 100}%`;
                }}
              />
            ) : (
              <div className="noimg noimg-desktop"><div className="noimg-in"><span className="noimg-mark" aria-hidden>S</span><span>No photo yet</span></div></div>
            )}
            {avail <= 0 && !preorder && <div className="soldout-overlay"><span>Sold Out</span></div>}
          </div>

          {N > 1 && (
            <div className="thumbs" ref={thumbsRef}>
              {product.images.map((im, i) => (
                <button key={i} className={i === img ? "active" : ""} onClick={() => goTo(i)} aria-label={"Image " + (i + 1)}>
                  <img src={imgSrc(im.url, 200) || im.url} srcSet={imgSrcSet(im.url, THUMB_WIDTHS)} sizes="72px"
                       alt={im.alt} loading="lazy" decoding="async" width={72} height={96} />
                </button>
              ))}
            </div>
          )}
          </div>
        </div>

        {/* ---------------- INFO ---------------- */}
        <div className="pdp-info">
          <h1>{product.title}</h1>
          {preorder && (
            <div className="pdp-preorder">
              <span className="pdp-preorder-badge">Pre-order</span>
              <span>Expected delivery {preDateStr}</span>
            </div>
          )}
          {saleEnds && product.comparePrice && product.comparePrice > price && new Date(saleEnds).getTime() > Date.now() && (
            <Countdown ends={saleEnds} />
          )}
          <div className="pdp-price">
            <b>৳{price.toLocaleString("en-IN")}</b>
            {product.comparePrice && product.comparePrice > price && (<><s>৳{product.comparePrice.toLocaleString("en-IN")}</s><span className="off">{off}% OFF</span></>)}
          </div>
          {/* Pack offers: the combo tiers from product.comboOffers are now a SWITCH the shopper
              can act on — 1-pack, or a 3-pack they fill with three colours and add in one tap.
              Tiers that are not cheaper are dropped by packOptions(), so this row never shows a
              "deal" that costs more than buying the same quantity one by one. */}
          {packs.length > 1 && (
            <div className="pack-block">
              <div className="pack-switch" role="radiogroup" aria-label="Pack size">
                {packs.map((option) => (
                  <button
                    key={option.qty}
                    type="button"
                    role="radio"
                    aria-checked={option.qty === pack.qty}
                    aria-label={`${option.label} — ৳${option.total.toLocaleString("en-IN")}`}
                    className={"pack-opt" + (option.qty === pack.qty ? " active" : "")}
                    onClick={() => choosePack(option)}
                  >
                    <b>{option.label}</b>
                    <span>{option.qty > 1 ? `৳${Math.round(option.unit).toLocaleString("en-IN")} each` : `৳${option.total.toLocaleString("en-IN")}`}</span>
                    {option.save > 0 && <em>save ৳${option.save.toLocaleString("en-IN")}</em>}
                  </button>
                ))}
              </div>
              {pack.qty > 1 && (
                <div className="pack-fill">
                  <div className="pack-slots">
                    {Array.from({ length: pack.qty }, (_, index) => {
                      const chosen = product.variants.find((v) => v.id === slots[index]) || null;
                      return (
                        <label className="pack-slot" key={index}>
                          <span className="pack-slot-n" aria-hidden>{index + 1}</span>
                          {product.variants.length ? (
                            <select
                              value={slots[index] ?? ""}
                              aria-label={`Item ${index + 1} — colour and size`}
                              onChange={(e) => setSlot(index, Number(e.target.value))}
                            >
                              {slots[index] == null && <option value="" disabled>Select</option>}
                              {product.variants.map((v) => {
                                const available = isVariantAvailable(v, preorder);
                                return (
                                  <option key={v.id} value={v.id} disabled={!available}>
                                    {variantLabel(v)}{available ? "" : " — sold out"}
                                  </option>
                                );
                              })}
                            </select>
                          ) : <span className="pack-slot-name">{chosen ? variantLabel(chosen) : product.title}</span>}
                        </label>
                      );
                    })}
                  </div>
                  <div className="pack-sum">
                    <span>
                      <b>৳{packPay.pay.toLocaleString("en-IN")}</b> total
                      {packPay.save > 0 && <> · save ৳{packPay.save.toLocaleString("en-IN")}</>}
                    </span>
                    {freeNote && <span className={"pack-free" + (freeNote.free ? " on" : "")}>{freeNote.text}</span>}
                    {plan && !plan.ok && <span className="pack-note">{plan.reason}</span>}
                  </div>
                </div>
              )}
              {pack.qty === 1 && comboHint && (
                <span className={"combo-hint" + (comboHint.done ? " done" : "")}>
                  {comboTiers.length
                    ? comboTiers.map((t) => `${t.qty}-pack e ৳${t.save.toLocaleString("en-IN")} save`).join(" · ")
                    : comboHint.text}
                </span>
              )}
            </div>
          )}
          {/* cross-product offer: "any 2 items → ৳200 off" applies across combo products, so it
              is only advertised on a product that is actually in the programme */}
          {product.comboEligible && deptTiers.length > 0 && (
            <div className="dept-offer">
              <span>
                <b>Mix &amp; match</b> — {deptTiers.map((t) => `any ${t.qty} items ৳${t.discount.toLocaleString("en-IN")} off`).join(" · ")}
              </span>
              {dept.next && (
                <span className="dept-offer-next">
                  Ar {dept.need} ta item nile ৳{dept.next.discount.toLocaleString("en-IN")} off
                  {dept.applied > 0 ? ` (ekhon ৳${dept.applied.toLocaleString("en-IN")} off cholche)` : ""}
                </span>
              )}
            </div>
          )}
          {giftProgress && (
            <div className="gift-progress">
              {giftProgress.unlocked
                ? <span>🎁 FREE gift unlocked! Cart e choose korun.</span>
                : <span>🎁 <b>৳{giftProgress.remaining.toLocaleString("en-IN")}</b> more lagbe {giftProgress.freeQty} ta FREE gift er jonno (৳{giftProgress.amount.toLocaleString("en-IN")}+ order)</span>}
              <div className="freebar"><i style={{ width: giftProgress.pct + "%" }} /></div>
            </div>
          )}
          {/* LiveWatching OFF per user request (component dormant in components/live-watching.tsx) */}
          <SoldCount productId={product.id} soldCount={soldCount} soldMode={soldMode} />
          {product.shortDesc && <p className="pdp-desc">{product.shortDesc}</p>}

          {/* ---- COLOR FAMILY selector (linked products, real navigation) ---- */}
          {colorFamily.length > 0 && (
            <div className="color-family">
              <div className="opt-label">Color {product.colorName ? <span style={{ textTransform: "none", letterSpacing: 0 }}>— {product.colorName}</span> : null}</div>
              <div className="color-family-row" ref={colorRowRef} id="product-color-options" role="group" aria-label="Available colors">
                <Link
                  href={"/products/" + product.slug}
                  className="color-swatch active"
                  aria-current="page"
                  aria-label={`${product.colorName || product.title} (current)`}
                  title={`${product.colorName || product.title} (current)`}
                >
                  {product.colorImage
                    ? <img src={imgSrc(product.colorImage, 200) || product.colorImage} srcSet={imgSrcSet(product.colorImage, THUMB_WIDTHS)} sizes="72px"
                           alt={product.colorName || product.title} width={72} height={90} loading="lazy" decoding="async" />
                    : <span className="color-swatch-fallback" aria-hidden>{(product.colorName || "?").slice(0, 1)}</span>}
                </Link>
                {visibleColorFamily.map((c) => (
                  <Link
                    key={c.id}
                    href={"/products/" + c.slug}
                    onPointerEnter={() => { for (const im of c.warmImages || []) warmImage(im); if (c.colorImage) warmImage(c.colorImage); }}
                    onTouchStart={() => { for (const im of c.warmImages || []) warmImage(im); if (c.colorImage) warmImage(c.colorImage); }}
                    className="color-swatch"
                    aria-label={`${c.colorName || c.slug}`}
                    title={c.colorName || c.slug}
                  >
                    {c.colorImage
                      ? <img src={imgSrc(c.colorImage, 200) || c.colorImage} srcSet={imgSrcSet(c.colorImage, THUMB_WIDTHS)} sizes="72px"
                             alt={c.colorName || c.slug} width={72} height={90} loading="lazy" decoding="async" />
                      : <span className="color-swatch-fallback" aria-hidden>{(c.colorName || "?").slice(0, 1)}</span>}
                  </Link>
                ))}
              </div>
              {hiddenColorCount > 0 && (
                <button type="button" className="color-family-more" aria-expanded={showAllColors} aria-controls="product-color-options" onClick={() => setShowAllColors((visible) => !visible)}>
                  {showAllColors ? "Show fewer colors" : `Show all colors (${hiddenColorCount} more)`}
                </button>
              )}
            </div>
          )}

          {sizes.length > 0 && (
            <>
              <div className="opt-label pdp-size-heading">
                <span>Size{size ? ` — ${size}` : ""}</span>
                <div className="pdp-size-links">
                  <button type="button" className="size-guide-link" onClick={() => setSizeGuide(true)}>Find my size</button>
                  {(sizeChartHtml || sizeChartImage) && <button type="button" className="sizechart-link" onClick={() => setChart(true)}>
                    <svg className="sizechart-icon" aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9l6-6 12 12-6 6L3 9zM9 7l2 2M12 10l2 2M15 13l2 2" /></svg>
                    Size chart
                  </button>}
                </div>
              </div>
              <div className="pdp-size-grid"><div className="sizes" role="group" aria-label="Select size">
                {sizes.map((s) => {
                  const stock = sizeStock[s] || 0;
                  return (
                    <button type="button" key={s} className={"size-btn" + (size === s ? " active" : "")} aria-pressed={size === s} disabled={stock <= 0 && !preorder}
                      onClick={() => { setSize(s); setQty(1); }}>{s}</button>
                  );
                })}
              </div></div>
            </>
          )}
          {colors.length > 0 && (
            <>
              <div className="opt-label">Color {color && <span style={{ textTransform: "none", letterSpacing: 0 }}>— {color}</span>}</div>
              <div className="sizes">
                {colors.map((c) => (
                  <button type="button" key={c} title={c} aria-label={c} aria-pressed={color === c} className={"color-dot" + (color === c ? " active" : "")}
                    style={{ background: c.toLowerCase() === "white" || c.toLowerCase() === "off-white" || c.toLowerCase() === "cream" ? "#f4f0e8" : c.toLowerCase() }}
                    onClick={() => { setColor(c); setQty(1); showColorImage(c); }} />
                ))}
              </div>
            </>
          )}

          <div style={{ marginTop: 10 }}>
            {preorder ? (
              <span className="stock-note">Pre-order — ships by {preDateStr}</span>
            ) : avail > 0 ? (
              <span className="stock-note">{avail <= 5 ? `Only ${avail} left — order soon` : "In stock"}</span>
            ) : <span className="stock-note low">Sold out</span>}
          </div>

          {!preorder && avail <= 0 && (
            <PdpWaitlist productId={product.id} variantId={activeVariant?.id ?? null} title={product.title} />
          )}

          <div className="pdp-actions">
            <div className="pdp-buy-row">
              {/* a multi-pack owns the quantity, so the stepper steps aside instead of fighting it */}
              {packs.length <= 1 && (
                <div className="qty" role="group" aria-label="Quantity">
                  <button type="button" onClick={() => setQty(Math.max(1, qty - 1))} aria-label="Decrease quantity">−</button>
                  <span>{qty}</span>
                  <button type="button" onClick={() => setQty(Math.min(qty + 1, preorder ? 99 : (avail || 1)))} aria-label="Increase quantity">+</button>
                </div>
              )}
              <button ref={addButtonRef} className="btn pdp-add" disabled={(avail <= 0 && !preorder) || adding} aria-busy={adding || undefined} onClick={addLine}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3.6 7.6h11L13.7 18.6a1.7 1.7 0 0 1-1.7 1.5H6.3a1.7 1.7 0 0 1-1.7-1.5z"/><path d="M6.7 7.6V6.1a3.6 3.6 0 0 1 7.2 0v1.5"/><path d="M19.7 2.8v4.4M17.5 5h4.4"/></svg>
                {adding && <span className="spinner" aria-hidden="true" />}<span style={adding ? { marginLeft: 8 } : undefined}>{adding ? "Adding…" : pack.qty > 1 ? `Add ${pack.qty} to cart · ৳${packPay.pay.toLocaleString("en-IN")}` : preorder ? "Pre-order" : "Add to cart"}</span>
              </button>
            </div>
            <button className="btn pdp-buy" disabled={(avail <= 0 && !preorder) || buying} aria-busy={buying || undefined} onClick={buyNow}>
              {buying && <span className="spinner" aria-hidden="true" />}<span style={buying ? { marginLeft: 8 } : undefined}>{buying ? "Processing…" : pack.qty > 1 ? `Buy now · ৳${packPay.pay.toLocaleString("en-IN")}` : "Buy it now"}</span>
            </button>
          </div>

          <EstimatedDelivery />
        </div>
      </div>

      {showStickyAdd && (
        <div className="pdp-sticky-add" role="region" aria-label="Quick add to cart">
          <div className="pdp-sticky-info">
            <span className="pdp-sticky-title">{product.title}</span>
            <div className="pdp-sticky-price"><b>৳{(pack.qty > 1 ? packPay.pay : price).toLocaleString("en-IN")}</b>{pack.qty > 1 ? <span> × {pack.qty}</span> : qty > 1 && <span> × {qty}</span>}</div>
          </div>
          {sizes.length > 0 && <label className="pdp-sticky-size"><span className="sr-only">Size</span><select aria-label="Change size" value={size || ""} onChange={(e) => { setSize(e.target.value); setQty(1); }}>
            {!size && <option value="" disabled>Size</option>}
            {sizes.map((s) => <option key={s} value={s} disabled={!product.variants.some((v) => v.size === s && (!color || v.color === color) && (preorder || (v.stock > 0 && product.stock > 0)))}>Size {s}{!sizeStock[s] ? " — Sold out" : ""}</option>)}
          </select></label>}
          <button type="button" className="btn pdp-sticky-button" disabled={(avail <= 0 && !preorder) || adding || buying} aria-busy={adding || undefined} onClick={addLine}>
            {adding ? "Adding…" : (avail <= 0 && !preorder) ? "Sold out" : pack.qty > 1 ? `Add ${pack.qty}` : preorder ? "Pre-order" : "Add to cart"}
          </button>
        </div>
      )}

      {/* ---- expandable rows (the reference: label left, + right, thin rules) ----
          native <details>/<summary> on purpose: no state, no JS round-trip, keyboard + screen-reader
          semantics for free, and — important — the full text ships inside the server HTML, so collapsing
          it visually does not hide it from Google or from the SSR render. */}
      {/* No "About this product" heading: the three rows are self-explanatory and a section
          title here only pushed the description further below the fold. */}
      <section className="section" style={{ padding: "16px 0 0" }}>
        <div className="acc">
          {/* Description starts OPEN — it is the reason most visitors are on this page, and
              the reference design shows it expanded with a − on the right. It is still a
              normal <details>, so the − collapses it and the + brings it back. `open` only
              seeds the attribute: React will not re-apply it on a re-render, so a visitor who
              closes it is not forced back open. */}
          {(product.description || product.shortDesc) && (
            <details className="acc-item" open>
              <summary><span>Description</span><i className="acc-ico" aria-hidden="true" /></summary>
              <div className="acc-body">
                {product.description ? <FormattedDescription text={product.description} /> : <p>{product.shortDesc}</p>}
              </div>
            </details>
          )}

          <details className="acc-item">
            <summary><span>Return &amp; care</span><i className="acc-ico" aria-hidden="true" /></summary>
            <div className="acc-body">
              <h4>Return &amp; exchange</h4>
              <p>Please check your product in the presence of the delivery agent. If you need to return it, please do so at the time of delivery, before the agent leaves.</p>
              <p>Exchanges are available within 2 days of delivery. The product must be undamaged, with all original tags intact. Damaged products or items without their original tags cannot be accepted for return or exchange.</p>
              <h4>Caring for it</h4>
              <p>Follow the care label inside the garment first, it is written for that exact fabric. As a rule: cold wash cotton and linen separately or inside out, no tumble dry, reshape while damp and iron on the reverse. Fold knitwear, hang shirting, and keep suede and wool away from damp.</p>
            </div>
          </details>

          <details className="acc-item">
            <summary><span>Need urgent delivery at Dhaka?</span><i className="acc-ico" aria-hidden="true" /></summary>
            <div className="acc-body">
              <p>If your delivery address is within Dhaka, we can arrange delivery via Pathao within 4 hours.</p>
              <p>For urgent delivery, message us on WhatsApp at <a href="https://wa.me/8801576450711" target="_blank" rel="noopener noreferrer" style={{ textDecoration: "underline", textUnderlineOffset: 3 }}>01576450711</a>.</p>
            </div>
          </details>
        </div>
      </section>

      {sizeGuide && <SizeRecommender title={product.title} categoryName={product.categoryName} categorySlug={product.categorySlug} sizeChartHtml={sizeChartHtml} sizes={sizes} stockMap={sizeStock} onClose={() => setSizeGuide(false)} onApply={(recommended) => { setSize(recommended); setQty(1); setSizeGuide(false); }} />}

      {/* size chart modal */}
      {chart && (sizeChartImage || sizeChartHtml) && (
        <div className="modal-bg sizechart-bg" onClick={() => setChart(false)}>
          <div className="modal sizechart-modal" onClick={(e) => e.stopPropagation()}>
            <button className="modal-close" onClick={() => setChart(false)} aria-label="Close">×</button>
            <h3>Size Chart</h3>
            {sizeChartImage && <img src={sizeChartImage} alt="Size chart" className="sizechart-img" />}
            {/* sizeChartHtml arrives pre-sanitised from the server page (lib/sanitize.ts) with
                the .sizechart-table class already merged in. The old code re-injected the raw
                DB value through a regex and no filtering — stored XSS on a public page. */}
            {!sizeChartImage && sizeChartHtml && <div dangerouslySetInnerHTML={{ __html: sizeChartHtml }} />}
            <p style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 14 }}>Measurements are approximate. Between sizes? We recommend sizing up.</p>
          </div>
        </div>
      )}

      {/* ---------- LIGHTBOX (zoom) ---------- */}
      {lightbox && (
        <div className="lightbox" onClick={() => setLightbox(false)}>
          <div className="lb-top" onClick={(e) => e.stopPropagation()}>
            <button title={lbZoom ? "Zoom out" : "Zoom in"} onClick={() => setLbZoom(!lbZoom)} aria-label="Toggle zoom">
              {lbZoom ? (
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3M8 11h6"/></svg>
              ) : (
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3M11 8v6M8 11h6"/></svg>
              )}
            </button>
            <button title="Close" onClick={() => setLightbox(false)} aria-label="Close">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M18 6 6 18M6 6l12 12"/></svg>
            </button>
          </div>
          <img
            src={product.images[lbIdx]?.url || product.images[0]?.url}
            alt={product.images[lbIdx]?.alt || product.title}
            className={lbZoom ? "zoomed" : ""}
            style={lbZoom ? { transformOrigin: "50% 50%" } : undefined}
            onClick={(e) => { e.stopPropagation(); setLbZoom(!lbZoom); }}
            onMouseMove={(e) => { if (lbZoom) { const r = e.currentTarget.getBoundingClientRect(); e.currentTarget.style.transformOrigin = `${((e.clientX - r.left) / r.width) * 100}% ${((e.clientY - r.top) / r.height) * 100}%`; } }}
            onTouchStart={onTouchStart}
            onTouchEnd={(e) => { e.stopPropagation(); onTouchEnd(e, true); }}
          />
          {N > 1 && (
            <>
              <button className="lb-nav prev" aria-label="Previous" onClick={(e) => { e.stopPropagation(); setLbZoom(false); setLbIdx(((lbIdx - 1) % N + N) % N); }}>‹</button>
              <button className="lb-nav next" aria-label="Next" onClick={(e) => { e.stopPropagation(); setLbZoom(false); setLbIdx((lbIdx + 1) % N); }}>›</button>
            </>
          )}
        </div>
      )}
    </>
  );
}


/* Lightweight markdown-ish renderer for admin-formatted descriptions:
   ## heading · **bold** · _italic_ · ~~small~~ · • / ✓ list items

   Font size, line height and the gaps between blocks are all `em` off --pdp-desc-size (Admin →
   Settings → Theme → "Description text size"), so changing that one number shrinks the text and
   pulls the spacing in with it instead of leaving the old gaps behind. Default is 14px, a notch
   below the 15.5px body copy, because the description is long-form and usually has no images. */
function FormattedDescription({ text }: { text: string }) {
  const inline = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|\s)_(.+?)_(?=\s|$|[,.;:!?)])/g, "$1<em>$2</em>")
      .replace(/~~(.+?)~~/g, '<span style="font-size:.85em;color:var(--muted)">$1</span>');
  const blocks: React.ReactNode[] = [];
  let list: { icon: string; text: string }[] = [];
  const flush = () => {
    if (list.length) {
      blocks.push(
        <ul key={"l" + blocks.length} className="pdp-desc-list">
          {list.map((li, i) => (
            <li key={i} className="pdp-desc-li">
              <span className="pdp-desc-bullet">{li.icon}</span>
              <span dangerouslySetInnerHTML={{ __html: inline(li.text) }} />
            </li>
          ))}
        </ul>
      );
      list = [];
    }
  };
  text.split("\n").forEach((raw, i) => {
    const line = raw.trimEnd();
    if (/^##\s+/.test(line)) { flush(); blocks.push(<h3 key={i} className="pdp-desc-h">{line.replace(/^##\s+/, "")}</h3>); }
    else if (/^[•✓]\s+/.test(line)) { list.push({ icon: line[0], text: line.replace(/^[•✓]\s+/, "") }); }
    else if (line.trim() === "") { flush(); }
    else { flush(); blocks.push(<p key={i} className="pdp-desc-p" dangerouslySetInnerHTML={{ __html: inline(line) }} />); }
  });
  flush();
  return <div className="pdp-desc-body">{blocks}</div>;
}
