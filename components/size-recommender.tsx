"use client";

import { useEffect, useRef, useState } from "react";
import { recommendSize } from "@/lib/size-rec";

type Props = {
  title: string; categoryName?: string; categorySlug?: string; sizeChartHtml: string | null;
  sizes: string[]; stockMap: Record<string, number>; onClose: () => void; onApply: (size: string) => void;
};

// This is a guide, not a promise of fit. Prefer a usable merchant chart, and
// never apply a size which is out of stock for the selected colour.
export default function SizeRecommender({ title, categoryName, categorySlug, sizeChartHtml, sizes, stockMap, onClose, onApply }: Props) {
  const [heightFeet, setHeightFeet] = useState(5);
  const [heightInches, setHeightInches] = useState(7);
  const heightCm = (heightFeet * 12 + heightInches) * 2.54;
  const [weightKg, setWeight] = useState(65);
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    close.current?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); closeRef.current(); return; }
      if (event.key !== "Tab") return;
      const nodes = panel.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled])');
      if (!nodes?.length) return;
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (event.shiftKey && (document.activeElement === first || !panel.current?.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", keydown);
    return () => { document.body.style.overflow = overflow; document.removeEventListener("keydown", keydown); if (previous?.isConnected) previous.focus(); };
  }, []);
  const result = recommendSize({ heightCm, weightKg, sizes, stockMap, productTitle: title, categoryName, categorySlug, sizeChartHtml });
  return (
    <div className="modal-bg size-guide-overlay" onClick={onClose}>
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby="size-guide-title" className="modal size-guide-modal" onClick={(e) => e.stopPropagation()}>
        <div className="size-guide-header"><h2 id="size-guide-title">Find my size</h2><button ref={close} type="button" className="size-guide-close" onClick={onClose} aria-label="Close size guide">×</button></div>
        <fieldset className="size-guide-field size-guide-height">
          <legend>Height</legend>
          <div className="size-guide-height-inputs">
            <label>Feet <select value={heightFeet} onChange={(e) => setHeightFeet(Number(e.target.value))} aria-label="Height in feet">{[4, 5, 6, 7].map((n) => <option key={n} value={n}>{n} ft</option>)}</select></label>
            <label>Inches <select value={heightInches} onChange={(e) => setHeightInches(Number(e.target.value))} aria-label="Height in inches">{Array.from({ length: 12 }, (_, n) => <option key={n} value={n}>{n} in</option>)}</select></label>
          </div>
        </fieldset>
        <label className="size-guide-field"><span>Weight <strong>{weightKg} kg</strong></span><input type="range" min="35" max="175" value={weightKg} onChange={(e) => setWeight(Number(e.target.value))} /></label>
        <div className="size-guide-result" aria-live="polite">
          {result.status === "uncertain" ? <p>We couldn’t suggest a size for these details. Please check the size chart or contact us.</p> : <>
            <div className="size-guide-suggestion">
              <span>Suggested size (approx.)</span>
              <div className="size-guide-values">
                <div><small>Numeric</small><strong>{result.numericSize || "—"}</strong></div>
                <div><small>Letter</small><strong>{result.alphaSize || "—"}</strong></div>
              </div>
              <small>Product size: {result.size}{result.status === "oos" ? " · Out of stock" : ""}</small>
            </div>
            <button type="button" className="btn" disabled={result.status !== "ok"} onClick={() => { if (result.status === "ok" && (stockMap[result.size] || 0) > 0) onApply(result.size); }}>Apply</button>
          </>}
        </div>
        <p className="size-guide-note">Numeric and letter sizes are approximate guides, not guaranteed equivalents. Apply selects the listed product size. Please check the size chart when available.</p>
      </div>
    </div>
  );
}
