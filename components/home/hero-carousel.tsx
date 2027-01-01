"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import SmartImg from "@/components/smart-img";
import { useRailSwipe } from "@/components/swipe-rail";
import { imgSrc } from "@/components/img-src";
import type { HomeHeroSlide } from "@/lib/home-hero";
import { tick } from "@/components/haptics";

function mobileSrcSet(src: string): string | undefined {
  if (!src) return undefined;
  const seen = new Set<string>();
  const candidates = [400, 600, 800]  // must be VARIANT_WIDTHS — anything else serves the full original
    .map((width) => ({ width, url: imgSrc(src, width) }))
    .filter(({ url }) => { if (!url || seen.has(url)) return false; seen.add(url); return true; });
  return candidates.length > 1 ? candidates.map(({ width, url }) => `${url} ${width}w`).join(", ") : src;
}

export default function HeroCarousel({ slides, intervalMs = 6_000, overlay = true }: { slides: HomeHeroSlide[]; intervalMs?: number; overlay?: boolean }) {
  const [index, setIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [manualPause, setManualPause] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [visible, setVisible] = useState(true);
  const indexRef = useRef(0);
  const pauseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  indexRef.current = index;

  const bounded = (next: number) => Math.min(slides.length - 1, Math.max(0, next));

  const railEl = useRef<HTMLDivElement | null>(null);

  const goTo = useCallback((next: number, behavior: ScrollBehavior = reducedMotion ? "auto" : "smooth") => {
    const railElement = railEl.current;
    if (!railElement || !slides.length) return;
    const target = bounded(next);
    railElement.scrollTo({ left: target * railElement.clientWidth, behavior });
    setIndex(target);
  }, [slides.length, reducedMotion]);

  const rail = useRailSwipe({ pages: () => slides.length, goTo });
  /* Both the gesture machine (rail.ref) and the scroll helpers need the same element.
     A stable callback ref wires both — calling the inner callback ref directly from an
     inline function would rebuild every render and re-attach the gesture listeners. */
  const setRail = useCallback((el: HTMLDivElement | null) => {
    rail.ref(el);
    railEl.current = el;
  }, [rail.ref]);

  const pauseAfterInteraction = () => {
    setManualPause(true);
    if (pauseTimer.current) clearTimeout(pauseTimer.current);
    pauseTimer.current = setTimeout(() => setManualPause(false), 12_000);
  };

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updateMotion = () => setReducedMotion(media.matches);
    const updateVisibility = () => setVisible(document.visibilityState === "visible");
    updateMotion();
    updateVisibility();
    media.addEventListener?.("change", updateMotion);
    document.addEventListener("visibilitychange", updateVisibility);
    return () => {
      media.removeEventListener?.("change", updateMotion);
      document.removeEventListener("visibilitychange", updateVisibility);
      if (pauseTimer.current) clearTimeout(pauseTimer.current);
    };
  }, []);

  // Autoplay: advance one slide every intervalMs. No progress bar — the slide
  // count dots already show position.
  useEffect(() => {
    if (slides.length < 2 || hovered || focused || manualPause || reducedMotion || !visible) return;
    const timer = window.setTimeout(() => goTo((indexRef.current + 1) % slides.length), intervalMs);
    return () => window.clearTimeout(timer);
    // goTo intentionally reads the current rail and motion preference.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, slides.length, hovered, focused, manualPause, reducedMotion, visible, intervalMs]);

  // Keyboard navigation on the hero (arrows + home/end) for desktop users.
  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (!slides.length) return;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") { event.preventDefault(); goTo(indexRef.current + 1); }
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") { event.preventDefault(); goTo(indexRef.current - 1); }
    else if (event.key === "Home") { event.preventDefault(); goTo(0); }
    else if (event.key === "End") { event.preventDefault(); goTo(slides.length - 1); }
  };

  if (!slides.length) return null;

  return (
    <section
      className="hero hero-carousel"
      aria-roledescription="carousel"
      aria-label="Featured collections"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false); }}
      onTouchStart={pauseAfterInteraction}
      onKeyDown={onKeyDown}
    >
      <div
        className="hero-rail"
        ref={setRail}
        onClickCapture={rail.capture.onClickCapture}
        onScroll={() => {
          const element = rail.node.current;
          if (!element) return;
          const next = Math.min(slides.length - 1, Math.max(0, Math.round(element.scrollLeft / Math.max(1, element.clientWidth))));
          // a user swipe landing on a new slide is a detent; autoplay/arrow/dot goTo() already set indexRef
          if (next !== indexRef.current) tick();
          setIndex(next);
        }}
      >
        {slides.map((slide, slideIndex) => {
          const active = slideIndex === index;
          const mobileSet = mobileSrcSet(slide.mobileImage);
          return (
            <article
              className={`hero-slide${active ? " is-active" : ""}`}
              key={slide.id}
              aria-roledescription="slide"
              aria-label={`${slideIndex + 1} of ${slides.length}`}
              aria-hidden={!active}
            >
              <div className="hero-media">
                <picture>
                  {mobileSet && <source media="(max-width: 700px)" srcSet={mobileSet} sizes="100vw" />}
                  <SmartImg
                    src={slide.image}
                    alt=""
                    className="hero-img"
                    priority={slideIndex === 0}
                    sizes="100vw"
                    widths={[600, 1000, 1200]}
                  />
                </picture>
              </div>
              <div className={"hero-overlay" + (overlay ? "" : " no-fade")}>
                <div className="container" style={{ width: "100%" }}>
                  <div className="hero-content">
                    {slide.eyebrow && <div className="eyebrow">{slide.eyebrow}</div>}
                    <h1>{slide.title}</h1>
                    {slide.subtitle && <p>{slide.subtitle}</p>}
                    {/* Each slide's own CTA (from Settings or the catalogue piece it features).
                        Slides with no custom CTA keep the generic "Shop now" fallback. */}
                    <div className="hero-actions">
                      <Link className="btn" href={slide.href || "/products"} prefetch tabIndex={active ? undefined : -1}>{slide.cta || "Shop now"}</Link>
                      {slide.cta2 && (
                        <Link className="btn btn-ghost" href={slide.href2 || slide.href || "/products"} prefetch tabIndex={active ? undefined : -1}>{slide.cta2}</Link>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </div>

    </section>
  );
}
