"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRailSwipe } from "@/components/swipe-rail";
import SmartImg from "@/components/smart-img";
import type { FeaturedDrop } from "@/lib/featured-drops";

/* Layered "peeking" card carousel for the Featured Drops rail.
   Cards overlap so the next card peeks behind the front one, and the active
   (front) card lifts up while its neighbours sink back — a layered stack
   instead of a flat row. Cards are 4:5. Swipe/drag (touch or touchpad),
   arrows and dots all turn the rail. */
export default function FeaturedDropsCarousel({ drops }: { drops: FeaturedDrop[] }) {
  const [index, setIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [visible, setVisible] = useState(true);
  const indexRef = useRef(0);
  indexRef.current = index;

  const bounded = (next: number) => Math.min(drops.length - 1, Math.max(0, next));

  const railEl = useRef<HTMLDivElement | null>(null);
  const goTo = useCallback((next: number, behavior: ScrollBehavior = reducedMotion ? "auto" : "smooth") => {
    const el = railEl.current;
    if (!el || !drops.length) return;
    const target = bounded(next);
    el.scrollTo({ left: target * el.clientWidth, behavior });
    setIndex(target);
  }, [drops.length, reducedMotion]);

  const rail = useRailSwipe({ pages: () => drops.length, goTo });
  const setRail = useCallback((el: HTMLDivElement | null) => {
    rail.ref(el);
    railEl.current = el;
  }, [rail.ref]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updateMotion = () => setReducedMotion(media.matches);
    const updateVisibility = () => setVisible(document.visibilityState === "visible");
    updateMotion(); updateVisibility();
    media.addEventListener?.("change", updateMotion);
    document.addEventListener("visibilitychange", updateVisibility);
    return () => {
      media.removeEventListener?.("change", updateMotion);
      document.removeEventListener("visibilitychange", updateVisibility);
    };
  }, []);

  // When the tab is hidden, snap the rail back to the active page so the
  // layered stack re-centres on return instead of showing a half-scrolled rail.
  useEffect(() => {
    if (visible && drops.length) goTo(indexRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (!drops.length) return;
    if (event.key === "ArrowRight") { event.preventDefault(); goTo(indexRef.current + 1); }
    else if (event.key === "ArrowLeft") { event.preventDefault(); goTo(indexRef.current - 1); }
    else if (event.key === "Home") { event.preventDefault(); goTo(0); }
    else if (event.key === "End") { event.preventDefault(); goTo(drops.length - 1); }
  };

  if (!drops.length) return null;

  return (
    <div
      className="fd-carousel"
      aria-roledescription="carousel"
      aria-label="Featured drops"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onKeyDown={onKeyDown}
    >
      <div
        className="fd-rail"
        ref={setRail}
        onClickCapture={rail.capture.onClickCapture}
        onScroll={() => {
          const el = railEl.current;
          if (!el) return;
          setIndex(Math.min(drops.length - 1, Math.max(0, Math.round(el.scrollLeft / Math.max(1, el.clientWidth)))));
        }}
      >
        {drops.map((drop, i) => {
          const active = i === index;
          return (
            <article
              className={"fd-card" + (active ? " is-active" : "")}
              key={drop.id}
              aria-roledescription="slide"
              aria-label={`${i + 1} of ${drops.length}`}
              aria-hidden={!active}
            >
              <Link className="fd-card-link" href={"/products/" + drop.slug} prefetch tabIndex={active ? undefined : -1}>
                <div className="fd-card-media">
                  <SmartImg
                    src={drop.image}
                    alt={drop.title}
                    className="fd-card-img"
                    priority={i === 0}
                    sizes="(max-width: 899px) 78vw, 300px"
                    widths={[400, 600, 800]}
                    fallback="/uploads/seed/hero.jpg"
                  />
                  {drop.badge && <span className="fd-card-badge">{drop.badge}</span>}
                  {drop.isNew && !drop.badge && <span className="fd-card-badge">New</span>}
                </div>
                <div className="fd-card-body">
                  <h3 className="fd-card-title">{drop.title}</h3>
                  <div className="fd-card-price">
                    <b>৳{drop.price.toLocaleString("en-IN")}</b>
                    {drop.comparePrice && drop.comparePrice > drop.price && (
                      <s>৳{drop.comparePrice.toLocaleString("en-IN")}</s>
                    )}
                  </div>
                  <span className="fd-card-cta">View drop <span aria-hidden>→</span></span>
                </div>
              </Link>
            </article>
          );
        })}
      </div>

      <div className="fd-ui">
        <button className="fd-arrow" aria-label="Previous" onClick={() => goTo(index - 1)} disabled={index === 0}>‹</button>
        <div className="fd-dots" role="tablist" aria-label="Featured drops">
          {drops.map((drop, i) => (
            <button
              key={drop.id}
              type="button"
              role="tab"
              aria-selected={i === index}
              aria-label={`Go to drop ${i + 1}`}
              className={"fd-dot" + (i === index ? " is-active" : "")}
              onClick={() => goTo(i)}
            />
          ))}
        </div>
        <button className="fd-arrow" aria-label="Next" onClick={() => goTo(index + 1)} disabled={index === drops.length - 1}>›</button>
      </div>
    </div>
  );
}
