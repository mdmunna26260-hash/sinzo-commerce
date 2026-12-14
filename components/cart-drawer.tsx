"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { imgSrc } from "./img-src";
import { useCart } from "./store";

const CartDrawerContext = createContext<(() => void) | null>(null);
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
      const focusable = drawerRef.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled])');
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

  const show = () => { openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; setOpen(true); };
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
                    {[line.size, line.color].filter(Boolean).length > 0 && <div className="cart-drawer-meta">{[line.size, line.color].filter(Boolean).join(" · ")}</div>}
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
