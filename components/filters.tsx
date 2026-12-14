"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";

/* Mobile filter drawer + desktop sidebar — one component, spec-exact.
   Sizes come from the DB (real variant sizes), never hardcoded. */
export default function Filters({ cats, sizes = [], mobileOpen, onClose, variant = "side" }: {
  cats: { name: string; slug: string }[]; sizes?: string[]; mobileOpen?: boolean; onClose?: () => void;
  /* Rendered twice (sidebar + drawer); duplicate DOM ids broke aria-labelledby. */
  variant?: "side" | "drawer";
}) {
  const sp = useSearchParams();
  const router = useRouter();
  const get = (k: string) => sp.get(k) || undefined;
  const [min, setMin] = useState(get("min") || "");
  const [max, setMax] = useState(get("max") || "");
  const [keyword, setKeyword] = useState(get("q") || "");
  const drawerRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => { setMin(get("min") || ""); setMax(get("max") || ""); setKeyword(get("q") || ""); /* eslint-disable-next-line */ }, [sp]);
  useEffect(() => {
    if (!mobileOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    drawerRef.current?.querySelector<HTMLButtonElement>('[aria-label="Close filters"]')?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); closeRef.current?.(); return; }
      if (event.key !== "Tab") return;
      const nodes = drawerRef.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled])');
      if (!nodes?.length) return;
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (event.shiftKey && (document.activeElement === first || !drawerRef.current?.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    const resize = () => { if (window.innerWidth >= 900) closeRef.current?.(); };
    document.addEventListener("keydown", keydown);
    window.addEventListener("resize", resize);
    return () => { document.removeEventListener("keydown", keydown); window.removeEventListener("resize", resize); document.body.style.overflow = overflow; previous?.focus(); };
  }, [mobileOpen]);

  const push = (patch: Record<string, string | undefined>) => {
    const params = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) params.set(k, v); else params.delete(k);
    }
    if (params.toString() !== sp.toString()) {
      window.dispatchEvent(new Event("sz_nav_start")); // results area → updating state
      router.push("/products" + (params.toString() ? "?" + params.toString() : ""), { scroll: false });
    }
    onClose?.();
  };

  const activeCount = ["category", "min", "max", "size", "color", "avail", "onsale"].filter((k) => get(k)).length;
  const hasAnyFilters = activeCount > 0 || !!get("q") || !!get("sort");

  const body = (variant: "side" | "drawer") => (
    <>
      {variant === "drawer" && <>
        <h2 className="flt-h" id="flt-keyword">Keyword</h2>
        <form className="filter-keyword" onSubmit={(event) => { event.preventDefault(); push({ q: keyword.trim() || undefined }); }}>
          <input aria-labelledby="flt-keyword" type="search" placeholder="Search products…" value={keyword} onChange={(event) => setKeyword(event.target.value)} maxLength={80} />
          <button type="submit">Search</button>
        </form>
      </>}
      <h2 className="flt-h" id={`flt-cat-${variant}`}>Categories</h2>
      <div role="radiogroup" aria-labelledby={`flt-cat-${variant}`}>
      <label><input type="radio" name="fcat" checked={!get("category")} onChange={() => push({ category: undefined })} />All</label>
      {cats.map((c) => (
        <label key={c.slug}>
          <input type="radio" name="fcat" checked={get("category") === c.slug} onChange={() => push({ category: c.slug })} />
          {c.name}
        </label>
      ))}
      </div>
      <h2 className="flt-h">Price (৳)</h2>
      <form className="price-row" onSubmit={(e) => {
        e.preventDefault();
        push({ min: min || undefined, max: max || undefined });
      }}>
        <input type="number" name="min" aria-label="Minimum price" placeholder="Min" value={min} onChange={(e) => setMin(e.target.value)} inputMode="numeric" />
        <span>—</span>
        <input type="number" name="max" aria-label="Maximum price" placeholder="Max" value={max} onChange={(e) => setMax(e.target.value)} inputMode="numeric" />
        <button type="submit" aria-label="Apply price filter">Go</button>
      </form>
      {sizes.length > 0 && (
        <>
          <h2 className="flt-h">Size</h2>
          {sizes.map((sz) => (
            <label key={sz}>
              <input type="checkbox" checked={get("size") === sz} onChange={() => push({ size: get("size") === sz ? undefined : sz })} />
              {sz}
            </label>
          ))}
        </>
      )}
      <h2 className="flt-h">Availability</h2>
      <label><input type="checkbox" checked={get("avail") === "1"} onChange={() => push({ avail: get("avail") === "1" ? undefined : "1" })} />In stock only</label>
      <label><input type="checkbox" checked={get("onsale") === "1"} onChange={() => push({ onsale: get("onsale") === "1" ? undefined : "1" })} />On sale</label>
    </>
  );

  return (
    <>
      {/* ---------- DESKTOP: compact sticky sidebar ---------- */}
      <aside className="filters side">{body("side")}</aside>

      {/* ---------- MOBILE: full-screen drawer ---------- */}
      <div className={"fdrawer-bg" + (mobileOpen ? " open" : "")} onClick={onClose} aria-hidden={!mobileOpen}>
        <div id="shop-filter-drawer" ref={drawerRef} className={"fdrawer" + (mobileOpen ? " open" : "")} role="dialog" aria-modal={mobileOpen ? "true" : undefined} aria-label="Filter products" onClick={(e) => e.stopPropagation()}>
          <div className="fdrawer-head">
            <b>Filter &amp; Search</b>
            <button onClick={onClose} aria-label="Close filters">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M18 6 6 18M6 6l12 12"/></svg>
            </button>
          </div>
          <div className="fdrawer-body filters">{body("drawer")}</div>
          <div className="fdrawer-foot">
            <button
              className="abtn"
              onClick={() => { setMin(""); setMax(""); setKeyword(""); window.dispatchEvent(new Event("sz_nav_start")); router.push("/products", { scroll: false }); onClose?.(); }}
              disabled={!hasAnyFilters}
            >Clear All</button>
            <button className="abtn primary" onClick={onClose}>Show Results{activeCount > 0 ? ` (${activeCount})` : ""}</button>
          </div>
        </div>
      </div>
    </>
  );
}

/* Sort dropdown — shared desktop + mobile toolbar */
export function SortSelect({ value }: { value: string }) {
  const sp = useSearchParams();
  const router = useRouter();
  return (
    <select className="sort-select" value={value} onChange={(e) => {
      const params = new URLSearchParams(sp.toString());
      if (e.target.value === "custom") params.delete("sort"); else params.set("sort", e.target.value);
      window.dispatchEvent(new Event("sz_nav_start")); // results area → updating state
      router.push("/products?" + params.toString(), { scroll: false });
    }} aria-label="Sort products">
      <option value="custom">Sort: Featured</option>
      <option value="custom2" disabled>—</option>
      <option value="new">Newest</option>
      <option value="oldest">Oldest</option>
      <option value="popular">Sort: Most viewed</option>
      <option value="price_asc">Price: Low to High</option>
      <option value="price_desc">Price: High to Low</option>
    </select>
  );
}
