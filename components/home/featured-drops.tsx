"use client";

import Link from "next/link";
import { useCallback, useRef, useState } from "react";
import SmartImg from "@/components/smart-img";
import type { FeaturedDrop } from "@/lib/featured-drops";

type Pos = "center" | "left-1" | "right-1" | "left-2" | "right-2" | "hidden";

/* 5-layer peeking card carousel for Featured Drops.
   Cards stack in depth around the active (center) card: the centre card is full
   size and shows its overlay (title/price/sizes/shop); the two cards on each side
   peek behind at decreasing scale, brightness and blur. Click a peeking card (or
   use the arrows / indicator lines / swipe) to bring it to the centre. */
export default function FeaturedDropsCarousel({ drops }: { drops: FeaturedDrop[] }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [sizeSel, setSizeSel] = useState<Record<number, number>>({}); // drop.id -> size index
  const total = drops.length;
  const startX = useRef(0);
  const isDragging = useRef(false);

  // Assign a 5-layer depth position to each card, circular around activeIndex.
  const positionFor = useCallback((idx: number): Pos => {
    if (!total) return "hidden";
    let diff = (idx - activeIndex + total) % total;
    if (diff > total / 2) diff -= total;
    if (diff === 0) return "center";
    if (diff === -1) return "left-1";
    if (diff === 1) return "right-1";
    if (diff === -2) return "left-2";
    if (diff === 2) return "right-2";
    return "hidden";
  }, [activeIndex, total]);

  const goTo = useCallback((next: number) => {
    if (!total) return;
    setActiveIndex(((next % total) + total) % total);
  }, [total]);

  const goPrev = () => goTo(activeIndex - 1);
  const goNext = () => goTo(activeIndex + 1);

  // Click-to-focus on a peeking card (ignores clicks on the size/shop controls).
  const onCardClick = (idx: number, e: React.MouseEvent<HTMLElement>) => {
    const target = e.target as Element;
    if (target.closest(".peek-size-btn") || target.closest(".peek-shop-btn")) return;
    if (idx !== activeIndex) goTo(idx);
  };

  const onSizeClick = (dropId: number, sIdx: number, e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    setSizeSel((prev) => ({ ...prev, [dropId]: sIdx }));
  };

  // Touch & mouse swipe on the viewport.
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    startX.current = e.clientX;
    isDragging.current = true;
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging.current) return;
    isDragging.current = false;
    const deltaX = e.clientX - startX.current;
    if (Math.abs(deltaX) > 45) {
      if (deltaX < 0) goTo(activeIndex + 1);
      else goTo(activeIndex - 1);
    }
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (!total) return;
    if (event.key === "ArrowRight") { event.preventDefault(); goTo(activeIndex + 1); }
    else if (event.key === "ArrowLeft") { event.preventDefault(); goTo(activeIndex - 1); }
    else if (event.key === "Home") { event.preventDefault(); goTo(0); }
    else if (event.key === "End") { event.preventDefault(); goTo(total - 1); }
  };

  if (!drops.length) return null;

  return (
    <div
      className="peek-carousel-viewport"
      id="peekViewport"
      aria-roledescription="carousel"
      aria-label="Featured drops"
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onKeyDown={onKeyDown}
      tabIndex={0}
    >
      <div className="peek-carousel-track" id="peekTrack" role="list">
        {drops.map((drop, idx) => {
          const pos = positionFor(idx);
          const active = pos === "center";
          const sizes = drop.sizes && drop.sizes.length ? drop.sizes : undefined;
          const selSize = sizeSel[drop.id] ?? 1;
          return (
            <article
              className="peek-card"
              key={drop.id}
              data-index={idx}
              data-pos={pos}
              role="listitem"
              aria-roledescription="slide"
              aria-label={`${idx + 1} of ${total}`}
              aria-hidden={!active}
              onClick={(e) => onCardClick(idx, e)}
            >
              <span className="peek-card-badge">
                {drop.badge || (drop.isNew ? "New" : drop.isBestSeller ? "Bestseller" : "")}
              </span>
              <SmartImg
                src={drop.image}
                alt={drop.title}
                className="peek-card-img"
                priority={idx === 0}
                sizes="(max-width: 640px) 245px, 280px"
                widths={[400, 600, 800]}
                fallback="/uploads/seed/hero.jpg"
              />
              <div className="peek-card-overlay">
                <h3 className="peek-card-title">{drop.title}</h3>
                <div className="peek-card-price">
                  <b>৳{drop.price.toLocaleString("en-IN")}</b>
                  {drop.comparePrice && drop.comparePrice > drop.price && (
                    <s>৳{drop.comparePrice.toLocaleString("en-IN")}</s>
                  )}
                </div>
                {sizes && sizes.length > 0 && (
                  <div className="peek-sizes">
                    {sizes.map((sz, sIdx) => (
                      <button
                        key={sIdx}
                        type="button"
                        className={"peek-size-btn" + (sIdx === selSize ? " active" : "")}
                        onClick={(e) => onSizeClick(drop.id, sIdx, e)}
                      >
                        {sz}
                      </button>
                    ))}
                  </div>
                )}
                <Link className="peek-shop-btn" href={"/products/" + drop.slug} onClick={(e) => e.stopPropagation()}>
                  Shop Now
                </Link>
              </div>
            </article>
          );
        })}
      </div>

      <div className="peek-controls">
        <button className="peek-nav-btn" id="peekPrev" aria-label="Previous drop" onClick={goPrev}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>
        <div className="peek-indicators" id="peekIndicators" role="tablist" aria-label="Featured drops">
          {drops.map((drop, idx) => (
            <button
              key={drop.id}
              type="button"
              role="tab"
              aria-selected={idx === activeIndex}
              aria-label={`Go to drop ${idx + 1}`}
              className={"peek-line" + (idx === activeIndex ? " active" : "")}
              onClick={() => goTo(idx)}
            />
          ))}
        </div>
        <button className="peek-nav-btn" id="peekNext" aria-label="Next drop" onClick={goNext}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M9 18l6-6-6-6" />
          </svg>
        </button>
      </div>
    </div>
  );
}
