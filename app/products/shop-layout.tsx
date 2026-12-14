"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import Filters, { SortSelect } from "@/components/filters";
import { Spinner } from "@/components/loading-ui";

/* ONE owner of the shop filtering UI:
   toolbar (count · Filter btn [mobile] · Sort) + single Filters instance
   (desktop sticky sidebar / mobile full-screen drawer) + main column.

   Loading state for filter/sort/search changes:
   Next runs these navigations as React transitions → the previous results
   stay visible (no flash). While the server re-render is in flight we mark
   the results area as "updating": subtle dim + toolbar spinner. Everything
   else (header, pills, filters) stays fully interactive. The state clears
   the moment the fresh results commit. */
export default function ShopLayout({ count, cats, sizes, children }: {
  count: number; cats: { name: string; slug: string }[]; sizes?: string[]; children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [updating, setUpdating] = useState(false);
  const sp = useSearchParams();
  const path = usePathname();
  const kids = useRef(children);

  // fresh results committed → loading done
  useEffect(() => { kids.current = children; setUpdating(false); }, [children]);

  useEffect(() => {
    const start = () => setUpdating(true);
    // programmatic pushes (sort select, filter drawer, chips-less controls)
    window.addEventListener("sz_nav_start", start);
    // Link clicks (category pills, removable chips, header category links).
    // BUBBLE phase on purpose: a click that another component cancelled (e.g. a swipe on a
    // product card's photo gallery, or its arrows) navigates nowhere, so nothing is "updating".
    // In the capture phase this used to fire first for those clicks too and — because the
    // navigation never happened — the results area stayed dimmed and unclickable forever.
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest?.("a[href*='/products']")) setUpdating(true);
    };
    /* The capture flag has to agree between add and remove or the listener is never detached.
       Removing it with `true` (as this used to) left a stale handler on `document` for every
       mount — they accumulated over navigations and dimmed a grid that was not updating. */
    const opts: AddEventListenerOptions = { capture: false };
    document.addEventListener("click", onClick, opts);
    return () => {
      window.removeEventListener("sz_nav_start", start);
      document.removeEventListener("click", onClick, opts);
    };
  }, []);

  // leaving the page or changing the base path → reset
  useEffect(() => { setUpdating(false); }, [path]);

  const activeCount = ["category", "min", "max", "size", "color", "avail", "onsale"].filter((k) => sp.get(k)).length;
  const hasFilters = activeCount > 0 || !!sp.get("q") || !!sp.get("sort");

  return (
    <>
      <div className="shop-toolbar">
        <div className="st-left">
          <div className="st-count-line">
            <span className="st-count">
              {updating && <Spinner size={13} className="st-spin" />}
              {count} {count === 1 ? "Product" : "Products"}
            </span>
            {hasFilters && <Link className="st-clear" href="/products" scroll={false}>Clear filters</Link>}
          </div>
          <button type="button" className="st-btn" onClick={() => setOpen(true)} aria-label={activeCount ? `Open filters, ${activeCount} active` : "Open filters"} aria-expanded={open} aria-controls="shop-filter-drawer">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M4 7h16M4 17h16M8 4v6M16 14v6"/></svg>
            <span>Filter</span>{activeCount > 0 && <span className="st-filter-count">{activeCount}</span>}
          </button>
        </div>
        <div className="st-right">
          <SortSelect value={sp.get("sort") || "custom"} />
        </div>
      </div>

      <div className="shop-layout">
        <div className="shop-side">
          <Filters cats={cats} sizes={sizes} mobileOpen={open} onClose={() => setOpen(false)} />
        </div>
        <main className={"shop-main" + (updating ? " updating" : "")} aria-busy={updating || undefined}>
          {children}
        </main>
      </div>
    </>
  );
}
