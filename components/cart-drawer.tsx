"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { imgSrc } from "./img-src";
import { getCfg, useCart, toast, type CartLine } from "./store";
import { deptProgress } from "@/lib/combo";
import { sortSizes } from "@/lib/sizes";

const CartDrawerContext = createContext<((opener?: HTMLElement | null) => void) | null>(null);
export function useOpenCartDrawer() { return useContext(CartDrawerContext); }

export default function CartDrawerProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const { lines, count, subtotal, ready, setQty, remove } = useCart();
  const pathname = usePathname();
  const drawerRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); setOpen(false); return; }
      if (e.key !== "Tab") return;
      const focusable = drawerRef.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), select:not([disabled])');
      if (!focusable?.length) return;
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (e.shiftKey && (document.activeElement === first || !drawerRef.current?.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (document.activeElement === last || !drawerRef.current?.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKey);
      if (openerRef.current?.isConnected) openerRef.current.focus();
    };
  }, [open]);

  /* Cross-product offer ("any 2 items → ৳200 off") — the rule already priced the cart, but
     nobody could SEE it, so a shopper with two eligible items never learned the third one
     was worth ৳400. Same numbers as checkout: units = qty of combo-department lines only. */
  const cfg = typeof document === "undefined" ? null : getCfg();
  const deptTiers = cfg?.combo?.enabled === false ? [] : cfg?.combo?.deptTiers;
  const deptUnits = lines.reduce((sum, line) => sum + (line.comboEligible ? line.qty || 1 : 0), 0);
  const dept = deptProgress(deptUnits, deptTiers);
  const deptPct = dept.next ? Math.min(100, Math.round((deptUnits / dept.next.qty) * 100)) : 100;

  const show = (opener?: HTMLElement | null) => { openerRef.current = opener || (document.activeElement instanceof HTMLElement ? document.activeElement : null); setOpen(true); };
  const close = () => setOpen(false);
  return (
    <CartDrawerContext.Provider value={show}>
      {children}
      {open && (
        <div className="cart-drawer-overlay" onClick={close}>
          <aside ref={drawerRef} className="cart-drawer" role="dialog" aria-modal="true" aria-labelledby="cart-drawer-title" onClick={(e) => e.stopPropagation()}>
            <div className="cart-drawer-heading">
              <h2 id="cart-drawer-title">Your cart <span>({ready ? count : "…"})</span></h2>
              <button ref={closeRef} type="button" className="cart-drawer-close" aria-label="Close cart" onClick={close}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
              </button>
            </div>
            {ready && lines.length > 0 && (dept.next || dept.applied > 0) && (
              <div className={"dept-nudge" + (dept.next ? "" : " done")} role="status">
                {dept.next ? (
                  <>
                    <span>
                      Ar <b>{dept.need}</b> ta item add korle <b>৳{dept.next.discount.toLocaleString("en-IN")}</b> off
                      {" "}(any {dept.next.qty} items)
                    </span>
                    <span className="dept-bar" aria-hidden="true"><i style={{ width: deptPct + "%" }} /></span>
                  </>
                ) : (
                  <span>৳{dept.applied.toLocaleString("en-IN")} combo discount applied ✓</span>
                )}
              </div>
            )}
            <div className="cart-drawer-content">
              {!ready ? <p role="status">Loading your cart…</p> : !lines.length ? (
                <div className="cart-drawer-empty"><p>Your cart is empty.</p><Link href="/products" className="btn btn-outline" onClick={close}>Start shopping</Link></div>
              ) : lines.map((line) => (
                <div className="cart-drawer-item" key={line.key}>
                  <Link href={"/products/" + line.slug} onClick={close} className="cart-drawer-image">
                    {line.image ? <img src={imgSrc(line.image, 200) || line.image} alt="" width={72} height={90} /> : <span aria-hidden="true" />}
                  </Link>
                  <div className="cart-drawer-item-info">
                    <Link href={"/products/" + line.slug} onClick={close} className="cart-drawer-item-title">{line.title}</Link>
                    {line.freeGift ? <div className="cart-drawer-meta">{[line.size, line.color].filter(Boolean).join(" · ")}</div> : <DrawerSizePicker line={line} /> }
                    <div className="cart-drawer-price">৳{(Number(line.price || 0) * (line.qty || 1)).toLocaleString("en-IN")}</div>
                    <div className="cart-drawer-actions">
                      <div className="qty">
                        <button type="button" aria-label={`Decrease quantity of ${line.title}`} onClick={() => line.qty <= 1 ? remove(line.key) : setQty(line.key, line.qty - 1)}>−</button>
                        <span aria-label={`Quantity ${line.qty}`}>{line.qty}</span>
                        <button type="button" aria-label={`Increase quantity of ${line.title}`} onClick={() => setQty(line.key, line.qty + 1)}>+</button>
                      </div>
                      <button type="button" className="cart-drawer-remove" onClick={() => remove(line.key)} aria-label={`Remove ${line.title}`}>Remove</button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
            {ready && lines.length > 0 && (
              <div className="cart-drawer-footer">
                <div className="cart-drawer-subtotal"><span>Items subtotal</span><strong>৳{subtotal.toLocaleString("en-IN")}</strong></div>
                <p>Delivery and eligible discounts are calculated at checkout.</p>
                <Link href="/checkout" className="btn" onClick={close}>Checkout</Link>
                <Link href="/cart" className="cart-drawer-view" onClick={close}>View full cart</Link>
              </div>
            )}
          </aside>
        </div>
      )}
    </CartDrawerContext.Provider>
  );
}


type SizeVariant = { id: number; size: string | null; color: string | null; stock: number; price: number | null };
function DrawerSizePicker({ line }: { line: CartLine }) {
  const { updateLine, lines } = useCart();
  const [variants, setVariants] = useState<SizeVariant[] | null>(null);
  const [stock, setStock] = useState(0);
  const [preorder, setPreorder] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    let active = true;
    fetch(`/api/cart/variant?productId=${line.productId}`).then((r) => { if (!r.ok) throw new Error(); return r.json(); }).then((data) => {
      if (!active) return;
      setVariants(data.variants || []); setStock(data.productStock); setPreorder(!!data.preorder);
    }).catch(() => { if (active) setMessage("Sizes unavailable. Please try again later."); });
    return () => { active = false; };
  }, [line.productId]);
  const candidates = (variants || []).filter((v) => (v.color || "") === (line.color || "") && !!v.size);
  const sizes = sortSizes(Array.from(new Set(candidates.map((v) => v.size!))));
  const changeSize = async (size: string) => {
    setBusy(true); setMessage("");
    try {
      const params = new URLSearchParams({ productId: String(line.productId), size });
      params.set("color", line.color || "");
      const response = await fetch(`/api/cart/variant?${params}`);
      const data = await response.json();
      if (!response.ok || !data.match || (data.match.color || "") !== (line.color || "")) { setMessage("That size is no longer available."); return; }
      const match = data.match;
      const existing = lines.find((l) => l.key === `${line.productId}:${match.id}` && l.key !== line.key && !l.freeGift);
      if (line.qty + (existing?.qty || 0) > match.stock) toast(`Quantity adjusted to available stock (${match.stock}).`);
      updateLine(line.key, { variantId: match.id, size, price: match.price, stock: match.stock });
    } catch { setMessage("Could not change size. Please try again."); }
    finally { setBusy(false); }
  };
  return <div className="cart-drawer-meta">
    {sizes.length > 0 ? <label className="cart-drawer-size">Size <select aria-label={`Change size for ${line.title}`} value={line.size || ""} disabled={busy} onChange={(e) => void changeSize(e.target.value)}>
      {!line.size && <option value="" disabled>Select</option>}
      {line.size && !sizes.includes(line.size) && <option value={line.size}>{line.size}</option>}
      {sizes.map((size) => {
        const available = candidates.some((v) => v.size === size && (preorder || (stock > 0 && v.stock > 0)));
        return <option key={size} value={size} disabled={!available && size !== line.size}>{size}{!available ? " — Sold out" : ""}</option>;
      })}
    </select></label> : line.size && <span>Size {line.size}</span>}
    {line.color && <span> · {line.color}</span>}
    {message && <div role="status">{message}</div>}
  </div>;
}
