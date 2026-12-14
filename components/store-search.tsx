"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { trackEvent } from "./store";
import { searchTerms } from "@/lib/search-terms";

type SearchProduct = { id: number; slug: string; title: string; image?: string | null; price?: number | null };
type SearchResult = { products: SearchProduct[]; noResults: boolean };

export default function StoreSearch({ categories, onClose }: { categories: { name: string; slug: string }[]; onClose: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const queryRef = useRef("");
  const [result, setResult] = useState<SearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    input.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); closeRef.current(); return; }
      if (event.key !== "Tab") return;
      const controls = dialog.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled])');
      if (!controls?.length) return;
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialog.current?.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = overflow; previous?.focus(); };
  }, []);

  useEffect(() => {
    const value = query.trim();
    setResult(null); setError("");
    // The server ignores terms shorter than two characters. Avoid accidentally
    // labelling its popular fallback as a matching result.
    if (searchTerms(value).length === 0) { setLoading(false); return; }
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch("/api/search?q=" + encodeURIComponent(value), { signal: controller.signal });
        if (!response.ok) throw new Error("Search unavailable");
        const data = await response.json();
        if (active && queryRef.current.trim() === value) setResult({ products: Array.isArray(data.products) ? data.products : [], noResults: !!data.noResults });
      } catch {
        if (active && queryRef.current.trim() === value && !controller.signal.aborted) setError("Search is unavailable right now. Please try again.");
      } finally { if (active && queryRef.current.trim() === value) setLoading(false); }
    }, 220);
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [query]);

  const value = query.trim();
  const changeQuery = (next: string) => { queryRef.current = next; setResult(null); setError(""); setLoading(false); setQuery(next); };
  const selectCategory = (name: string) => { changeQuery(name.replace(/^(?:↳\s*)+/, "")); input.current?.focus(); };
  const recordSearch = () => { if (value.length >= 2) trackEvent("Search", { search_string: value }); };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!value) return;
    recordSearch(); onClose(); router.push("/products?q=" + encodeURIComponent(value));
  };

  return (
    <div className="search-overlay store-search-overlay" onClick={onClose}>
      <div ref={dialog} className="search-panel store-search" role="dialog" aria-modal="true" aria-label="Search products" onClick={(event) => event.stopPropagation()}>
        <form className="store-search-form" onSubmit={submit} role="search">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>
          <input ref={input} value={query} onChange={(event) => changeQuery(event.target.value)} placeholder="Search products…" aria-label="Search products" maxLength={80} autoCapitalize="none" spellCheck={false} />
          {query && <button className="store-search-clear" type="button" onClick={() => { changeQuery(""); input.current?.focus(); }}>Clear</button>}
          <button type="button" className="store-search-close" aria-label="Close search" onClick={onClose}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
        </form>
        <div className="store-search-body">
          {!value && <div>
            <div className="store-search-heading"><span>Browse categories</span><span>Tap to search</span></div>
            <div className="store-search-tags">{categories.slice(0, 8).map((category) => <button type="button" key={category.slug} onClick={() => selectCategory(category.name)}>{category.name.replace(/^(?:↳\s*)+/, "")}</button>)}</div>
            {!categories.length && <p className="search-hint">Start typing to find a product.</p>}
          </div>}
          {value && searchTerms(value).length === 0 && <p className="search-hint">Enter at least two letters or numbers to search.</p>}
          {loading && <p className="search-hint" role="status">Searching…</p>}
          {error && <p className="search-hint" role="status">{error}</p>}
          {result && <div aria-live="polite">
            <div className="store-search-heading"><span>{result.noResults ? "No matches — popular picks" : "Matching products"}</span></div>
            <div className="store-search-results">
              {result.products.slice(0, 6).map((product) => <Link key={product.id} href={"/products/" + product.slug} onClick={() => { recordSearch(); onClose(); }}>
                {product.image ? <img src={product.image} alt="" loading="lazy" /> : <span className="store-search-placeholder" aria-hidden="true" />}
                <span className="store-search-title">{product.title}</span>
                {product.price != null && <strong>৳{Number(product.price).toLocaleString("en-IN")}</strong>}
              </Link>)}
            </div>
            {!result.noResults && result.products.length > 0 && <Link className="store-search-all" href={"/products?q=" + encodeURIComponent(value)} onClick={() => { recordSearch(); onClose(); }}>View all results →</Link>}
          </div>}
        </div>
      </div>
    </div>
  );
}
