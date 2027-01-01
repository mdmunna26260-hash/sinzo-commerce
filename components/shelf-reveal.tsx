"use client";
import { useState, type ReactNode } from "react";

/* Product shelf that shows the first `initial` products (3 columns x 2 rows) and reveals the rest
   in place when "View all" is pressed. All products are rendered by the server (the children),
   so they are in the HTML for SEO and the reveal is CSS-only — the grid hides
   `:nth-child(n+7)` until `.is-open` is set (see globals.css, "Product shelves"). */
export default function ShelfReveal({ children, count, initial = 6, id }: { children: ReactNode; count: number; initial?: number; id: string }) {
  const [open, setOpen] = useState(false);
  const more = count > initial;
  return (
    <>
      <div id={id} className={"shelf-grid shelf-reveal-grid" + (open ? " is-open" : "")} data-initial={initial}>
        {children}
      </div>
      {more && (
        <div className="shelf-more">
          <button type="button" className="shelf-more-btn" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
            {open ? "Show less" : `View all (${count})`}
          </button>
        </div>
      )}
    </>
  );
}
