"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCart, trackEvent, trackPageView, toast, captureAttribution, newEventId, setTrackingEmail, setTrackingName, setTrackingPhone } from "@/components/store";
import { normalizeBDPhone, isValidBDPhone } from "@/lib/phone";
import { imgSrc, imgSrcSet } from "@/components/parts";
import { checkoutTotals, couponDiscount, nonNegativeAmount, maxOutsideDeliveryOverride } from "@/lib/checkout-pricing";
import { bestBundleSavings } from "@/lib/combo";
import { getCaptureKey, nextCaptureRevision, clearCaptureKey, captureSignature, PENDING_RECOVERY_KEY } from "@/lib/recovery-client";

declare global { interface Window { __SZ_SHIPPING?: any; __SZ_CHECKOUT?: any } }

export default function CheckoutPage() {
  const { lines, subtotal, comboSavings, effectiveSubtotal, clear, ready, setQty, remove, replace, add } = useCart();
  const router = useRouter();
  const cfg = useMemo(() => {
    try { return JSON.parse(document.getElementById("sz-cfg")?.textContent || "{}"); } catch { return {}; }
  }, []);
  const [recoveryPricing, setRecoveryPricing] = useState<any>(null);
  const [recoveryToken, setRecoveryToken] = useState<string | null>(null);
  const [recoveryStage, setRecoveryStage] = useState("idle");
  const [recoveryRequest, setRecoveryRequest] = useState(0);
  const [recoveryMessage, setRecoveryMessage] = useState("");
  const [recoveryWarnings, setRecoveryWarnings] = useState<string[]>([]);
  const [pendingRecovery, setPendingRecovery] = useState<any>(null);
  const recoveryActive = useRef(false);
  const orderInFlight = useRef(false);
  const currentLines = useRef(lines); currentLines.current = lines;
  const captureRequest = useRef<AbortController | null>(null);
  const purchaseEvent = useRef<string | null>(null);
  const [captureStatus, setCaptureStatus] = useState("");
  const shipCfg = recoveryPricing?.shipping || cfg?.shipping || {};
  const inside = nonNegativeAmount(shipCfg.insideDhaka, 80);
  const outside = nonNegativeAmount(shipCfg.outsideDhaka, 140);
  const checkoutCfg = cfg?.checkout;
  const manual = checkoutCfg?.manualPayments || {};
  /* Every manual channel carries the same shape so the payment card can render one
     instructions block for all of them: what to do, which number/account to send to (and
     copy), and what the proof-of-payment field is called. */
  const manualOptions = [
    manual.nagad?.enabled
      ? {
          id: "NAGAD", label: "Nagad", short: "Nagad", brand: "nagad",
          accountType: "Nagad Personal (Send Money)",
          number: manual.nagad.number || "",
          note: manual.nagad.name ? `Account name: ${manual.nagad.name}` : "",
          instructions: "Open Nagad → Send Money → send the exact amount to the number below, then copy the TrxID from the receipt.",
          trxLabel: "Transaction ID (TrxID)",
        }
      : null,
    manual.bkash?.enabled
      ? {
          id: "BKASH", label: "bKash", short: "bKash", brand: "bkash",
          accountType: "bKash Personal (Send Money)",
          number: manual.bkash.number || "",
          note: manual.bkash.name ? `Account name: ${manual.bkash.name}` : "",
          instructions: "Open bKash → Send Money → send the exact amount to the number below, then copy the TrxID from the receipt.",
          trxLabel: "Transaction ID (TrxID)",
        }
      : null,
    manual.bank?.enabled
      ? {
          id: "BANK", label: "Bank transfer", short: "Bank", brand: "bank",
          accountType: manual.bank.bankName || "Bank transfer",
          number: manual.bank.accountNo || "",
          note: [manual.bank.accountName, manual.bank.branch ? `Branch ${manual.bank.branch}` : "", manual.bank.routing ? `Routing ${manual.bank.routing}` : ""].filter(Boolean).join(" · "),
          instructions: "Transfer the exact amount to the account below (NPSB/BEFTN), then submit the reference number from your bank statement.",
          trxLabel: "Reference / TrxID",
        }
      : null,
  ].filter(Boolean) as { id: string; label: string; short: string; brand: string; accountType: string; number: string; note: string; instructions: string; trxLabel: string }[];

  const [form, setForm] = useState({ name: "", phone: "", email: "", address: "", area: "INSIDE_DHAKA", notes: "" });
  const [coupon, setCoupon] = useState("");
  const [couponOpen, setCouponOpen] = useState(false);
  const [giftRule, setGiftRule] = useState<any>(null);
  const [giftOpen, setGiftOpen] = useState(false);
  const [giftPick, setGiftPick] = useState<Record<number, number>>({});
  const [applied, setApplied] = useState<any>(null);
  const [errors, setErrors] = useState<any>({});
  const [busy, setBusy] = useState(false);
  const [cbusy, setCBusy] = useState(false);
  const [payment, setPayment] = useState("COD");
  const [trxId, setTrxId] = useState("");
  const [senderNumber, setSenderNumber] = useState("");
  /* Online payment starts open when a manual channel is already the selected method — a
     returning visitor must not have to click the card again to see the number to pay to. */
  const [onlineOpen, setOnlineOpen] = useState(false);
  const [pmError, setPmError] = useState("");
  const [copied, setCopied] = useState(false);

  const [bundles, setBundles] = useState<any[]>([]);
  useEffect(() => { fetch("/api/gift-rule").then((r) => r.json()).then(setGiftRule).catch(() => {}); }, []);
  useEffect(() => { fetch("/api/combo-bundles").then((r) => r.json()).then((d) => setBundles(d.bundles || [])).catch(() => {}); }, []);
  const bundleSavings = bestBundleSavings(lines, bundles);
  // free-gift entitlement: RAW subtotal of non-gift, non-excluded lines vs tiers
  const giftExcl = new Set<number>(giftRule?.excludeProductIds || []);
  const giftEligibleSubtotal = lines.reduce((s, l) => s + (l.freeGift || giftExcl.has(l.productId) ? 0 : (l.qty || 1) * l.price), 0);
  const giftUsed = lines.filter((l) => l.freeGift).reduce((s, l) => s + l.qty, 0);
  let giftEntitled = 0;
  if (giftRule?.enabled) for (const t of giftRule.tiers || []) if (giftEligibleSubtotal >= t.amount) giftEntitled = Math.max(giftEntitled, t.freeQty);
  const giftRemaining = Math.max(0, giftEntitled - giftUsed);
  const chooseGift = (p: any, variantId: number) => {
    const v = p.variants.find((x: any) => x.id === variantId) || p.variants[0];
    add({ productId: p.id, variantId: v?.id, slug: p.slug, title: p.title + " (FREE GIFT)", image: p.image || undefined, price: 0, qty: 1, size: v?.size || undefined, color: v?.color || undefined, stock: 99, freeGift: true } as any);
    setGiftOpen(false); toast("Free gift added 🎁");
  };
  const netSubtotal = effectiveSubtotal - bundleSavings; // combo tiers + bundle already applied
  const discount = couponDiscount(netSubtotal, applied);
  const { deliveryFee: ship, total } = checkoutTotals({
    subtotal: netSubtotal, discount, area: form.area, shipping: shipCfg, freeship: applied?.freeship,
    outsideOverride: maxOutsideDeliveryOverride(lines as any),
  });

  /* InitiateCheckout was never sent before: Meta only saw AddToCart and then
     AddPaymentInfo, so the funnel read Add to cart -> Purchase with nothing in between.
     Declared here with the other hooks ON PURPOSE — this page has early returns
     (loading / empty cart) below, and a hook placed after one of them changes the hook
     count between renders (React error #310, blank page). The effect guards itself. */
  const beginCheckoutSent = useRef(false);
  useEffect(() => {
    if (beginCheckoutSent.current || !ready || !lines.length || !total) return;
    beginCheckoutSent.current = true;
    trackPageView("/checkout");
    trackEvent("InitiateCheckout", {
      value: total, currency: "BDT", num_items: lines.reduce((a, l) => a + l.qty, 0),
      content_type: "product",
      content_ids: lines.map((l) => String(l.productId)),
      contents: lines.map((l) => ({ id: String(l.productId), quantity: l.qty, item_price: l.price })),
    });
  }, [ready, lines, total]);

  useLayoutEffect(() => {
    const readLink = () => {
      const fragment = new URLSearchParams(location.hash.slice(1));
      let token = fragment.get("recover");
      if (token) {
        try { sessionStorage.setItem(PENDING_RECOVERY_KEY, token); } catch {}
        fragment.delete("recover");
        history.replaceState(history.state, "", location.pathname + location.search + (fragment.size ? "#" + fragment : ""));
      } else { try { token = sessionStorage.getItem(PENDING_RECOVERY_KEY); } catch {} }
      if (token) { recoveryActive.current = true; setRecoveryToken(token); setRecoveryStage("loading"); setRecoveryRequest(n => n + 1); }
    };
    readLink(); window.addEventListener("hashchange", readLink);
    return () => window.removeEventListener("hashchange", readLink);
  }, []);
  const applyRecovery = (saved: any) => {
    clearCaptureKey();
    replace(saved.lines);
    setForm({ ...saved.contact, email: saved.contact.email || "", notes: saved.notes || "" });
    setCoupon(saved.couponCode || ""); setApplied(saved.applied || null);
    setCouponOpen(Boolean(saved.couponCode && !saved.applied));
    setRecoveryPricing(saved.pricing || null); setRecoveryWarnings(saved.warnings || []);
    setPendingRecovery(null); setRecoveryStage("restored");
    setRecoveryMessage("Your saved cart is restored. Please review the current prices and delivery details.");
  };
  useEffect(() => {
    if (!recoveryToken || !ready) return;
    const controller = new AbortController();
    (async () => {
      try {
        const response = await fetch("/api/checkout/recover", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: recoveryToken }), signal: controller.signal });
        const saved = await response.json();
        if (!response.ok) throw new Error(saved.error || "This recovery link could not be opened");
        if (!saved.lines.length) {
          setRecoveryStage("error"); setRecoveryMessage("The saved items are no longer available. Please browse our current products.");
          setRecoveryWarnings(saved.warnings || []); setRecoveryToken(null); recoveryActive.current = false; return;
        }
        const existing = currentLines.current;
        if (existing.length && captureSignature(existing) !== captureSignature(saved.lines)) {
          setPendingRecovery(saved); setRecoveryStage("choice"); setRecoveryMessage("You already have a different cart. Restore the saved cart or keep your current one?");
        } else applyRecovery(saved);
      } catch (e: any) {
        if (controller.signal.aborted) return;
        setRecoveryStage("error"); setRecoveryMessage(e.message || "Could not recover cart");
        setRecoveryToken(null); recoveryActive.current = false;
      } finally { if (!controller.signal.aborted) { try { sessionStorage.removeItem(PENDING_RECOVERY_KEY); } catch {} } }
    })();
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recoveryToken, ready, recoveryRequest]);

  useEffect(() => {
    // prefill from customer account (cookie or ?ct= token)
    (async () => {
      try {
        const ct = new URLSearchParams(location.search).get("ct");
        const headers: HeadersInit = ct ? { Authorization: "Bearer " + ct } : {};
        const r = await fetch("/api/auth/me", { headers });
        if (!r.ok) return;
        const j = await r.json();
        const c = j.customer || {};
        if (recoveryActive.current) return;
        if (c.phone) setTrackingPhone(c.phone);
        setForm((f) => ({
          ...f,
          name: f.name || c.name || "",
          phone: f.phone || c.phone || "",
          email: f.email || c.email || "",
          address: f.address || c.address || "",
          area: c.area === "OUTSIDE_DHAKA" ? "OUTSIDE_DHAKA" : f.area,
        }));
      } catch {}
    })();
  }, [recoveryStage]);
  /* Guest identity typed into the form → cached for Meta advanced matching. Anything
     typed after this point (AddPaymentInfo, Purchase, later visits) reaches Meta with
     ph/em/fn/ln instead of just fbp + IP, which is the "user data parameters" Meta's
     Events Manager diagnostics ask for. */
  useEffect(() => {
    const p = form.phone.replace(/[\s-]/g, "");
    if (/^01[3-9]\d{8}$/.test(p)) setTrackingPhone(p);
  }, [form.phone]);
  useEffect(() => {
    if (form.email.trim()) setTrackingEmail(form.email);
  }, [form.email]);
  useEffect(() => {
    if (form.name.trim().length >= 3) setTrackingName(form.name);
  }, [form.name]);

  useEffect(() => {
    if (!ready || !lines.length || busy || orderInFlight.current || ["loading", "choice"].includes(recoveryStage)) return;
    const phone = normalizeBDPhone(form.phone);
    if (!isValidBDPhone(phone) || form.name.trim().length < 3 || form.address.trim().length < 10) return;
    const key = getCaptureKey(); if (!key) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      if (orderInFlight.current) return;
      captureRequest.current = controller;
      setCaptureStatus("Saving checkout…");
      try {
        const response = await fetch("/api/checkout/start", { method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal, keepalive: true, body: JSON.stringify({
          captureKey: key, revision: nextCaptureRevision(),
          items: lines.map(l => ({ productId: l.productId, variantId: l.variantId || null, qty: l.qty })),
          phone, name: form.name.trim(), address: form.address.trim(), email: form.email.trim(),
          area: form.area, notes: form.notes, couponCode: applied?.code || null,
        }) });
        const saved = await response.json();
        if (!response.ok) throw new Error();
        setCaptureStatus(saved.closed ? "" : "Checkout saved");
      } catch { if (!controller.signal.aborted) setCaptureStatus("Could not save cart changes. You can still try placing your order."); }
    }, 800);
    const saveOnLeave = () => {
      if (orderInFlight.current || controller.signal.aborted) return;
      const body = JSON.stringify({ captureKey: key, revision: nextCaptureRevision(), items: lines.map(l => ({ productId: l.productId, variantId: l.variantId || null, qty: l.qty })), phone, name: form.name.trim(), address: form.address.trim(), email: form.email.trim(), area: form.area, notes: form.notes, couponCode: applied?.code || null });
      navigator.sendBeacon?.("/api/checkout/start", new Blob([body], { type: "application/json" }));
    };
    window.addEventListener("pagehide", saveOnLeave);
    return () => { clearTimeout(timer); controller.abort(); window.removeEventListener("pagehide", saveOnLeave); };
  }, [ready, lines, form.phone, form.name, form.address, form.email, form.area, form.notes, applied?.code, busy, recoveryStage]);

  const recoveryBanner = recoveryStage !== "idle" ? (
    <div className={"recovery-banner " + (recoveryStage === "error" ? "error" : "")} role="status" aria-live="polite">
      <p>{recoveryStage === "loading" ? "Restoring your saved cart…" : recoveryMessage}</p>
      {recoveryWarnings.length > 0 && <ul>{recoveryWarnings.map((warning, i) => <li key={i}>{warning}</li>)}</ul>}
      {pendingRecovery && <div className="recovery-actions">
        <button type="button" className="abtn primary" onClick={() => applyRecovery(pendingRecovery)}>Restore saved cart</button>
        <button type="button" className="abtn" onClick={() => { setPendingRecovery(null); setRecoveryToken(null); recoveryActive.current = false; setRecoveryStage("kept"); setRecoveryMessage("Your current cart was kept."); }}>Keep current cart</button>
      </div>}
    </div>
  ) : null;

  if (!ready || recoveryStage === "loading") {
    return (
      <div className="container" aria-busy="true">
        {recoveryBanner}
        <div className="cart-head" style={{ margin: "26px 0 18px" }}><div className="sk-line" style={{ width: 190, height: 26, margin: 0 }} /></div>
        {[0, 1].map((i) => (
          <div key={i} style={{ display: "flex", gap: 14, padding: "14px 0", borderBottom: "1px solid var(--line)" }}>
            <div className="sk-block" style={{ width: 78, height: 104, margin: 0, flex: "none" }} />
            <div style={{ flex: 1 }}>
              <div className="sk-line" style={{ width: "52%", margin: "6px 0" }} />
              <div className="sk-line" style={{ width: "26%", margin: "6px 0" }} />
              <div className="sk-line" style={{ width: "18%", margin: "6px 0" }} />
            </div>
          </div>
        ))}
        <div className="sk-line" style={{ width: 150, height: 30, margin: "22px 0 0" }} />
        <span className="sr-only">Loading your cart…</span>
      </div>
    );
  }
  if (lines.length === 0 && !busy) {
    return (
      <div className="container">
        {recoveryBanner}
        <div className="empty" style={{ padding: "130px 20px" }}>
          <h3>Nothing to check out</h3>
          <p>Your cart is empty.</p><br /><Link className="btn" href="/products">Browse Products</Link>
        </div>
      </div>
    );
  }

  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  /* Copy the account number without the dashes, so the paste lands in the app's number
     field as one clean string. Falls back to a hidden textarea on http (the sandbox preview
     is not a secure context, so navigator.clipboard is undefined there). */
  const copyAccount = async (m: { id: string; number: string }) => {
    const value = (m.number || "").replace(/[\s-]/g, "");
    if (!value) return;
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(value); ok = true; }
    } catch { ok = false; }
    if (!ok) {
      const ta = document.createElement("textarea");
      ta.value = value;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { ok = document.execCommand("copy"); } catch {}
      document.body.removeChild(ta);
    }
    setCopied(ok);
    toast(ok ? `Copied ${value}` : `Number: ${value}`);
    window.setTimeout(() => setCopied(false), 2000);
  };


  const applyCoupon = async () => {
    if (!coupon.trim() || cbusy || busy) return;
    setCBusy(true);
    try {
      const r = await fetch("/api/coupon", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: coupon.trim(), subtotal: effectiveSubtotal, phone: normalizeBDPhone(form.phone) || undefined }) });
      const j = await r.json();
      if (r.ok && j.valid) { setApplied(j); setCouponOpen(false); toast(`Coupon ${j.code} applied ✓`); } else { setApplied(null); toast(j.error || "Invalid coupon"); }
    } catch { toast("Network error"); }
    setCBusy(false);
  };

  const validate = (): boolean => {
    const e: any = {};
    if (!form.name.trim() || form.name.trim().length < 3) e.name = "Please enter your full name";
    const normalizedPhone = normalizeBDPhone(form.phone);
    if (!isValidBDPhone(normalizedPhone)) e.phone = "Enter a valid BD mobile number (01676450711 or +8801676450711)";
    if (!form.address.trim() || form.address.trim().length < 10) e.address = "Please enter your full address (house, road, area)";
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const placeOrder = async () => {
    if (busy || cbusy || orderInFlight.current || recoveryStage === "choice") return;
    if (payment !== "COD" && trxId.trim().length < 6) {
      // open the card so the field the customer forgot is on screen, then say it inline
      setOnlineOpen(true);
      const m = manualOptions.find((x) => x.id === payment);
      setPmError(`Please enter your ${m?.label || "payment"} ${m?.trxLabel || "TrxID"} before placing the order.`);
      toast("Transaction ID (TrxID) din — jeta send korar por peyechen");
      return;
    }
    if (!validate()) { window.scrollTo({ top: 0, behavior: "smooth" }); return; }
    orderInFlight.current = true; captureRequest.current?.abort(); setBusy(true);
    trackEvent("AddPaymentInfo", { value: total, currency: "BDT" });
    // Purchase fires below, only after the server confirms the committed order,
    // with the order code as the shared Meta event_id (see the r.ok branch).
    const eventId = purchaseEvent.current || (purchaseEvent.current = newEventId());
    try {
      const r = await fetch("/api/checkout", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form, phone: normalizeBDPhone(form.phone), paymentMethod: payment,
          trxId: payment === "COD" ? undefined : trxId,
          senderNumber: payment === "COD" ? undefined : senderNumber.trim(),
          captureKey: getCaptureKey(), recoveryToken: recoveryStage === "restored" ? recoveryToken : undefined,
          couponCode: applied?.code || null, purchaseEventId: eventId,
          attribution: captureAttribution(),
          items: lines.map((l) => ({ productId: l.productId, variantId: l.variantId || null, qty: l.qty })),
        }),
      });
      const j = await r.json();
      if (r.ok) {
        clearCaptureKey(); clear();
        // Fire the browser Purchase only now that the server has confirmed the
        // committed order. Its Meta event_id is the order code — the same id the
        // server CAPI Purchase used — so Meta dedupes the pair into one purchase.
        // TikTok keeps the checkout-minted eventId, as before. A reused checkout
        // (retry/recovery of an already-counted order) must not fire again: the
        // server copy is already the counted one.
        if (!j.reused) {
          setTrackingPhone(normalizeBDPhone(form.phone));
          if (form.email) setTrackingEmail(form.email);
          if (form.name) setTrackingName(form.name);
          trackEvent("Purchase", {
            value: Number(j.total), currency: "BDT", order_id: String(j.code || ""),
            content_type: "product",
            content_ids: Array.isArray(j.contentIds) ? j.contentIds : [],
            contents: Array.isArray(j.contents) ? j.contents : [],
            num_items: Number(j.numItems) || 0,
          }, { eventId, metaEventId: String(j.code || "") || undefined });
        }
        router.push(`/order/success?code=${j.code}&ph=${encodeURIComponent(normalizeBDPhone(form.phone))}`);
      } else {
        toast(j.error || "Could not place order");
        if (j.errors) setErrors(j.errors);
        orderInFlight.current = false; setBusy(false);
      }
    } catch {
      toast("Network error — please try again");
      orderInFlight.current = false; setBusy(false);
    }
  };

  return (
    <div className="container checkout-page checkout-minimal">
      {recoveryBanner}
      <div className="checkout-head">
        <h1 className="checkout-h1">Checkout</h1>
        <Link className="btn checkout-home-btn" href="/" aria-label="Back to home">← Home</Link>
      </div>
      <div className="checkout-layout checkout-minimal-layout">
        <section className="checkout-minimal-form" aria-label="Delivery details">
          <div className="checkout-minimal-fields">
            <div className="field checkout-field">
              <label className="checkout-label" htmlFor="checkout-phone">Mobile number</label>
              <input
                id="checkout-phone"
                type="tel"
                value={form.phone}
                onChange={(e) => set("phone", e.target.value)}
                placeholder="Mobile number"
                inputMode="numeric"
                autoComplete="tel"
                required
                aria-invalid={Boolean(errors.phone) || undefined}
                aria-describedby={errors.phone ? "checkout-phone-error" : undefined}
              />
              {errors.phone && <div className="err" id="checkout-phone-error">{errors.phone}</div>}
            </div>
            <div className="field checkout-field">
              <label className="checkout-label" htmlFor="checkout-email">Email (optional)</label>
              <input
                id="checkout-email"
                type="email"
                value={form.email}
                onChange={(e) => set("email", e.target.value)}
                placeholder="Email (optional)"
                autoComplete="email"
                aria-invalid={Boolean(errors.email) || undefined}
                aria-describedby={errors.email ? "checkout-email-error" : undefined}
              />
              {errors.email && <div className="err" id="checkout-email-error">{errors.email}</div>}
            </div>
            <div className="field checkout-field">
              <label className="checkout-label" htmlFor="checkout-name">Full name</label>
              <input
                id="checkout-name"
                value={form.name}
                onChange={(e) => set("name", e.target.value)}
                placeholder="Full name"
                autoComplete="name"
                required
                aria-invalid={Boolean(errors.name) || undefined}
                aria-describedby={errors.name ? "checkout-name-error" : undefined}
              />
              {errors.name && <div className="err" id="checkout-name-error">{errors.name}</div>}
            </div>
            <div className="field checkout-field">
              <label className="checkout-label" htmlFor="checkout-address">Address (house, road, thana, district)</label>
              <textarea
                id="checkout-address"
                value={form.address}
                onChange={(e) => set("address", e.target.value)}
                placeholder="Address (house, road, thana, district)"
                autoComplete="street-address"
                rows={3}
                required
                aria-invalid={Boolean(errors.address) || undefined}
                aria-describedby={errors.address ? "checkout-address-error" : undefined}
              />
              {errors.address && <div className="err" id="checkout-address-error">{errors.address}</div>}
            </div>
          </div>

          <div className="checkout-area-picker" role="radiogroup" aria-label="Delivery area">
            <label className={"checkout-area-option" + (form.area === "INSIDE_DHAKA" ? " selected" : "")}>
              <input
                className="checkout-area-input"
                type="radio"
                name="delivery-area"
                value="INSIDE_DHAKA"
                checked={form.area === "INSIDE_DHAKA"}
                onChange={() => set("area", "INSIDE_DHAKA")}
              />
              <span className="checkout-area-radio" aria-hidden="true" />
              <span className="checkout-area-name">Inside Dhaka</span>
              <span className="checkout-area-fee">৳{inside.toLocaleString("en-IN")}</span>
            </label>
            <label className={"checkout-area-option" + (form.area === "OUTSIDE_DHAKA" ? " selected" : "")}>
              <input
                className="checkout-area-input"
                type="radio"
                name="delivery-area"
                value="OUTSIDE_DHAKA"
                checked={form.area === "OUTSIDE_DHAKA"}
                onChange={() => set("area", "OUTSIDE_DHAKA")}
              />
              <span className="checkout-area-radio" aria-hidden="true" />
              <span className="checkout-area-name">Outside Dhaka</span>
              <span className="checkout-area-fee">৳{outside.toLocaleString("en-IN")}</span>
            </label>
            {errors.area && <div className="err checkout-area-error">{errors.area}</div>}
          </div>

          <details className="checkout-note-disclosure">
            <summary>Add an order note <span>Optional</span></summary>
            <label className="sr-only" htmlFor="checkout-notes">Order notes</label>
            <textarea
              id="checkout-notes"
              value={form.notes}
              onChange={(e) => set("notes", e.target.value)}
              placeholder="Any special instructions"
              rows={2}
            />
          </details>

          {/* Payment. Two parent cards, as designed: Cash on Delivery on its own, and one
              expandable "Online payment" card that holds the Nagad / bKash / bank channels,
              the account number with a copy button, and the TrxID field. The old version put
              all four methods in a single flex row, where every label wrapped to 3-5 lines and
              "send money, then submit TrxID" was printed three times. */}
          <div className="checkout-payment-row">
            <div className="checkout-payment-head">
              <span className="checkout-payment-heading" id="checkout-payment-label">Payment</span>
            </div>

            <div className="checkout-payment-list">
              <label className={"checkout-pm-card" + (payment === "COD" ? " selected" : "")}>
                  <input
                    className="checkout-area-input"
                    type="radio"
                    name="payment"
                    value="COD"
                    checked={payment === "COD"}
                    onChange={() => { setPayment("COD"); setOnlineOpen(false); setPmError(""); }}
                  />
                  <span className="checkout-area-radio" aria-hidden="true" />
                  <span className="checkout-pm-text">
                    <span className="checkout-pm-title">Cash on delivery</span>
                  </span>
              </label>

              {manualOptions.length > 0 && (() => {
                const active = manualOptions.find((m) => m.id === payment) || manualOptions[0];
                const online = payment !== "COD";
                return (
                  <div className={"checkout-pm-card checkout-pm-online" + (online ? " selected" : "")}>
                    <button
                      type="button"
                      className="checkout-pm-head"
                      aria-expanded={onlineOpen}
                      onClick={() => {
                        if (payment === "COD") { setPayment(manualOptions[0].id); setOnlineOpen(true); }
                        else setOnlineOpen(!onlineOpen);
                        setPmError("");
                      }}
                    >
                      <span className="checkout-area-radio" data-checked={online} aria-hidden="true" />
                      <span className="checkout-pm-text">
                        <span className="checkout-pm-title">
                          <span className="checkout-pm-label">Online payment</span>
                          {/* the accepted channel names sit on the header itself, so the customer
                              can see bKash/Nagad/Bank before opening the card */}
                          <span className="checkout-pm-pills">
                            {manualOptions.map((m) => (
                              <span key={m.id} className={"checkout-pm-pill pm-brand-" + m.brand}>{m.short}</span>
                            ))}
                          </span>
                        </span>
                      </span>
                      <span className="checkout-pm-chevron" aria-hidden="true">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M19 9l-7 7-7-7" />
                        </svg>
                      </span>
                    </button>

                    {onlineOpen && (
                      <div className="checkout-pm-body">
                        <div className="checkout-pm-channels" role="radiogroup" aria-label="Payment channel">
                          {manualOptions.map((m) => {
                            const on = m.id === active.id;
                            return (
                              <button
                                key={m.id}
                                type="button"
                                className={"checkout-pm-channel" + (on ? " selected" : "")}
                                role="radio"
                                aria-checked={on}
                                onClick={() => { setPayment(m.id); setOnlineOpen(true); setPmError(""); }}
                              >
                                <span className="checkout-pm-channel-left">
                                  <span className="checkout-area-radio" data-checked={on} aria-hidden="true" />
                                  <span className="checkout-pm-channel-name">{m.short}</span>
                                </span>
                                <span className={"checkout-pm-dot pm-brand-" + m.brand} aria-hidden="true" />
                              </button>
                            );
                          })}
                        </div>

                        <div className="checkout-pm-detail">
                          <p className="checkout-pm-instr">{active.instructions}</p>

                          <div className="checkout-pm-account">
                            <div className="checkout-pm-account-text">
                              <span className="checkout-pm-kicker">{active.accountType}</span>
                              <span className="checkout-pm-number">{active.number}</span>
                            </div>
                            <button
                              type="button"
                              className={"checkout-pm-copy" + (copied ? " done" : "")}
                              onClick={() => copyAccount(active)}
                            >
                              {copied ? (
                                <><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>Copied</>
                              ) : (
                                <><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>Copy</>
                              )}
                            </button>
                          </div>

                          {active.note && <div className="checkout-pm-note">{active.note}</div>}

                          <div className="checkout-pm-fields">
                            <label className="checkout-pm-trx">
                              <span className="checkout-pm-trx-label">Sender number</span>
                              <span className="checkout-pm-input-wrap">
                                <svg className="checkout-pm-input-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                                  <rect x="5" y="2" width="14" height="20" rx="2" /><path d="M12 18h.01" />
                                </svg>
                                <input
                                  type="tel"
                                  inputMode="tel"
                                  value={senderNumber}
                                  onChange={(e) => setSenderNumber(e.target.value)}
                                  placeholder="01XXXXXXXXX"
                                  autoComplete="tel"
                                />
                              </span>
                            </label>
                            <label className="checkout-pm-trx">
                              <span className="checkout-pm-trx-label">
                                {active.trxLabel} <b aria-hidden="true">*</b>
                              </span>
                              <input
                                value={trxId}
                                onChange={(e) => { setTrxId(e.target.value.toUpperCase()); setPmError(""); }}
                                placeholder="e.g. 8HG5K2XN9Q"
                                autoCapitalize="characters"
                                autoComplete="off"
                                aria-invalid={!!pmError}
                              />
                            </label>
                          </div>

                          <div className="checkout-pm-foot">
                            <span>Selected: <b>{active.label}</b></span>
                            <span>Send exact: <b>৳{Math.round(total).toLocaleString("en-IN")}</b></span>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

            </div>

            {pmError && <div className="err checkout-pm-error" role="alert">{pmError}</div>}
          </div>
        </section>

        <aside className="checkout-summary" aria-labelledby="checkout-summary-title">
          <h2 id="checkout-summary-title">Your order</h2>
          <div className="checkout-order-items">
            {lines.map((l) => (
              <div className="checkout-order-item" key={l.key}>
                <img
                  src={imgSrc(l.image, 160) || l.image}
                  srcSet={imgSrcSet(l.image, [120, 200])}
                  sizes="48px"
                  alt=""
                  width={48}
                  height={62}
                  loading="lazy"
                  decoding="async"
                />
                <div className="checkout-order-copy">
                  <div className="checkout-order-name">{l.title}{l.freeGift && <span style={{ color: "var(--ok)", fontSize: 11, fontWeight: 700 }}> FREE</span>}{l.preorder && <span className="po-tag">Pre-order</span>}</div>
                  <div className="checkout-order-variant">{[l.size, l.color].filter(Boolean).join(" · ")}</div>
                  <div className="checkout-order-actions">
                    <div className="mini-qty" aria-label={`Quantity: ${l.qty}`}>
                      <button type="button" onClick={() => setQty(l.key, l.qty - 1)} aria-label={`Decrease ${l.title}{l.freeGift && <span style={{ color: "var(--ok)", fontSize: 11, fontWeight: 700 }}> FREE</span>} quantity`}>−</button>
                      <span>{l.qty}</span>
                      <button type="button" onClick={() => setQty(l.key, l.qty + 1)} aria-label={`Increase ${l.title}{l.freeGift && <span style={{ color: "var(--ok)", fontSize: 11, fontWeight: 700 }}> FREE</span>} quantity`}>+</button>
                    </div>
                    <button type="button" className="checkout-item-remove" onClick={() => remove(l.key)}>Remove</button>
                  </div>
                </div>
                <div className="checkout-order-price">৳{(l.price * l.qty).toLocaleString("en-IN")}</div>
              </div>
            ))}
          </div>

          <div className="checkout-totals">
            {giftRule?.enabled && giftEntitled > 0 && (
              <div className="sum-row" style={{ color: "var(--ok)" }}>
                <span>🎁 {giftRemaining > 0 ? `${giftRemaining} ta FREE gift available` : "Free gift in cart ✔"}</span>
                {giftRemaining > 0 && <button type="button" className="abtn" style={{ padding: "2px 10px" }} onClick={() => setGiftOpen(true)}>Choose gift</button>}
              </div>
            )}
            <div className="sum-row"><span>Subtotal</span><span>৳{subtotal.toLocaleString("en-IN")}</span></div>
            {comboSavings > 0 && <div className="sum-row checkout-discount"><span>Combo offer</span><span>−৳{comboSavings.toLocaleString("en-IN")}</span></div>}
            {bundleSavings > 0 && <div className="sum-row checkout-discount"><span>Bundle offer</span><span>−৳{bundleSavings.toLocaleString("en-IN")}</span></div>}
            {discount > 0 && <div className="sum-row checkout-discount"><span>Discount ({applied.code})</span><span>−৳{discount.toLocaleString("en-IN")}</span></div>}
            <div className="sum-row"><span>Delivery</span><span>{ship === 0 ? "Free" : "৳" + ship.toLocaleString("en-IN")}</span></div>
            <div className="sum-row total"><span>Total</span><span>৳{total.toLocaleString("en-IN")}</span></div>
          </div>
          {giftOpen && (
            <div className="modal-bg" onClick={() => setGiftOpen(false)}>
              <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560, maxHeight: "80vh", overflow: "auto" }}>
                <h3 style={{ marginTop: 0 }}>🎁 Choose your free gift ({giftRemaining} left)</h3>
                {(giftRule.pool || []).map((p: any) => (
                  <div key={p.id} style={{ display: "flex", gap: 10, alignItems: "center", border: "1px solid var(--line)", borderRadius: 10, padding: 8, marginBottom: 8 }}>
                    {p.image && <img src={p.image} alt="" style={{ width: 48, height: 60, objectFit: "cover", borderRadius: 6 }} />}
                    <div style={{ flex: 1 }}><b>{p.title}</b><div style={{ fontSize: 12, color: "var(--muted)" }}>worth ৳{p.price} — FREE</div></div>
                    <select value={giftPick[p.id] || ""} onChange={(e) => setGiftPick({ ...giftPick, [p.id]: Number(e.target.value) })} style={{ maxWidth: 110 }}>
                      <option value="">Size…</option>
                      {(p.variants || []).map((v: any) => <option key={v.id} value={v.id}>{[v.size, v.color].filter(Boolean).join(" · ") || "One size"}</option>)}
                    </select>
                    <button className="abtn" disabled={!giftPick[p.id]} onClick={() => chooseGift(p, giftPick[p.id])}>Add free</button>
                  </div>
                ))}
                <button className="btn btn-outline" onClick={() => setGiftOpen(false)}>Close</button>
              </div>
            </div>
          )}

          {!applied && (
            <button type="button" className="checkout-coupon-toggle" aria-expanded={couponOpen} aria-controls="checkout-coupon-entry" onClick={() => setCouponOpen((open) => !open)}>
              Add a coupon <span aria-hidden="true">{couponOpen ? "−" : "+"}</span>
            </button>
          )}
          <div id="checkout-coupon-entry" hidden={!couponOpen || !!applied}>
            <div className="coupon-row">
              <input placeholder="Coupon code" value={coupon} onChange={(e) => setCoupon(e.target.value.toUpperCase())} disabled={busy} aria-label="Coupon code" />
              <button className="abtn" onClick={applyCoupon} type="button" disabled={busy || cbusy || !coupon.trim()} aria-busy={cbusy || undefined}>
                {cbusy && <span className="spinner" aria-hidden="true" />}{cbusy ? "Checking" : "Apply"}
              </button>
            </div>
          </div>
          {applied && (
            <div className="coupon-applied">
              <span className="promo-badge ok">Coupon <b>{applied.code}</b> applied{discount > 0 && <> · −৳{discount.toLocaleString("en-IN")}</>}</span>
              <button type="button" className="promo-remove" onClick={() => { setApplied(null); setCoupon(""); }} aria-label="Remove coupon">×</button>
            </div>
          )}
          {captureStatus && <p className="checkout-capture-status" aria-live="polite">{captureStatus}</p>}
        </aside>
      </div>

      {/* Floating bottom bar — full viewport width, always on screen, so the CTA is one tap
          away from anywhere on the page. It is outside the grid on purpose: a `position:
          fixed` child of a transformed/filtered ancestor would be positioned against that
          ancestor instead of the viewport. */}
      <div className="checkout-submit-bar">
        <button className="btn btn-accent checkout-submit" onClick={placeOrder} disabled={busy || cbusy || recoveryStage === "choice"} aria-busy={busy || undefined}>
          {busy && <span className="spinner" aria-hidden="true" />}
          <span>{busy ? "Processing order…" : "Place order"}</span>
          {!busy && (
            <>
              <span className="checkout-submit-dot" aria-hidden="true">·</span>
              <span className="checkout-submit-total">৳{total.toLocaleString("en-IN")}</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}
