"use client";

import Link from "next/link";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import SmartImg from "@/components/smart-img";
import { tick } from "@/components/haptics";
import type { FeaturedDrop } from "@/lib/featured-drops";

type Pos = "center" | "left-1" | "right-1" | "left-2" | "right-2" | "hidden";

/* Featured Drops — a wheel of peeking cards.
   The carousel keeps one continuous rotation value (in "cards"). A swipe turns the wheel
   under the finger; on release it keeps spinning with the swipe's momentum, so a fast flick
   travels further and ends sooner-but-faster. Every card that passes the centre is a detent:
   a short vibration whose strength follows how fast the wheel is turning. The pose table
   The pose numbers are NOT kept here. They live once, in globals.css, as --pk-* custom
   properties on .peek-carousel-viewport (overridden at ≤640px). readPose() reads them back,
   so the drag maths, the inline poses and the CSS data-pos fallback always agree. */

type Pose = { x: number[]; scale: number[]; opacity: number[]; brightness: number[]; step: number };

const readPose = (el: HTMLElement | null): Pose => {
  const cs = el ? getComputedStyle(el) : null;
  const n = (name: string) => parseFloat(cs?.getPropertyValue(name) ?? "") || 0;
  const x1 = n("--pk-x1");
  return {
    x: [0, x1, n("--pk-x2")],
    scale: [1, n("--pk-s1"), n("--pk-s2")],
    opacity: [1, n("--pk-o1"), n("--pk-o2")],
    brightness: [1, n("--pk-b1"), n("--pk-b2")],
    step: x1 || 1,
  };
};

const sample = (values: number[], a: number) => {
  const i = Math.min(1, Math.floor(a));
  const f = Math.min(a, 2) - i;
  return values[i] + (values[i + 1] - values[i]) * f;
};

function poseFor(d: number, t: Pose) {
  const a = Math.abs(d);
  const sign = d < 0 ? -1 : 1;
  const z = Math.max(0, Math.round(30 - a * 10));
  if (a >= 3) return { transform: `translateX(${sign * t.x[2]}px) scale(0.5)`, opacity: "0", filter: "brightness(0.55)", zIndex: "0" };
  const fade = a <= 2 ? 1 : 3 - a; // the card beyond the last layer fades out as it leaves
  return {
    transform: `translateX(${sign * sample(t.x, a)}px) scale(${sample(t.scale, a)})`,
    opacity: String(sample(t.opacity, a) * fade),
    filter: `brightness(${sample(t.brightness, a)})${a > 1 ? ` blur(${(Math.min(a, 2) - 1).toFixed(2)}px)` : ""}`,
    zIndex: String(z),
  };
}

export default function FeaturedDropsCarousel({ drops }: { drops: FeaturedDrop[] }) {
  const total = drops.length;
  const [activeIndex, setActiveIndex] = useState(0);
  const cardRefs = useRef<(HTMLElement | null)[]>([]);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const pose = useRef<Pose>(readPose(null));

  // continuous wheel position, in cards
  const rot = useRef(0);
  const raf = useRef<number | null>(null);
  const lastPaint = useRef({ t: 0, r: 0 });
  const lastDetent = useRef(0);
  const reducedMotion = useRef(false);

  // drag state
  const dragging = useRef(false);
  const dragStartX = useRef(0);
  const dragStartRot = useRef(0);
  const dragMoved = useRef(false);
  const samples = useRef<{ t: number; x: number }[]>([]);

  const mod = (n: number) => ((n % total) + total) % total;

  /* Write every card's pose for the current rotation and fire a detent when a new card reaches centre. */
  const paint = useCallback(() => {
    if (!total) return;
    const now = performance.now();
    const r = rot.current;
    const t = pose.current;
    for (let idx = 0; idx < total; idx += 1) {
      const el = cardRefs.current[idx];
      if (!el) continue;
      let d = mod(idx - r);
      if (d > total / 2) d -= total;
      const p = poseFor(d, t);
      el.style.transform = p.transform;
      el.style.opacity = p.opacity;
      el.style.filter = p.filter;
      el.style.zIndex = p.zIndex;
    }
    // wheel speed in cards per second, from the last paint
    const dt = Math.max(1, now - lastPaint.current.t);
    const speed = (Math.abs(r - lastPaint.current.r) / dt) * 1000;
    lastPaint.current = { t: now, r };
    const detent = Math.round(r);
    if (detent !== lastDetent.current) {
      lastDetent.current = detent;
      // a slow turn is a light click, a fast spin is a buzz
      tick(Math.round(Math.min(18, Math.max(4, 3 + speed * 0.8))));
    }
    setActiveIndex(mod(detent));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [total]);

  const stopSpin = () => {
    if (raf.current != null) cancelAnimationFrame(raf.current);
    raf.current = null;
  };

  /* Spin the wheel to `target` (in cards) over `duration` ms with an ease-out curve. */
  const spinTo = useCallback((target: number, duration: number) => {
    stopSpin();
    if (reducedMotion.current || duration <= 0) {
      rot.current = target;
      paint();
      return;
    }
    const from = rot.current;
    const start = performance.now();
    const frame = (now: number) => {
      const k = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - k, 3);
      rot.current = from + (target - from) * eased;
      paint();
      raf.current = k < 1 ? requestAnimationFrame(frame) : null;
    };
    raf.current = requestAnimationFrame(frame);
  }, [paint]);

  /* Turn the wheel to card `index` by the shortest way round. */
  const goTo = useCallback((index: number) => {
    if (!total) return;
    const base = Math.round(rot.current);
    let diff = mod(index) - mod(base);
    if (diff > total / 2) diff -= total;
    if (diff < -total / 2) diff += total;
    if (diff === 0) return;
    spinTo(base + diff, Math.min(1000, 520 + Math.abs(diff) * 70));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [total, spinTo]);

  useLayoutEffect(() => {
    // re-read the CSS pose whenever the breakpoint (where the --pk-* values change) or motion setting changes
    const big = window.matchMedia("(max-width: 640px)");
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => { pose.current = readPose(viewportRef.current); reducedMotion.current = motion.matches; paint(); };
    sync();
    big.addEventListener?.("change", sync);
    motion.addEventListener?.("change", sync);
    return () => {
      big.removeEventListener?.("change", sync);
      motion.removeEventListener?.("change", sync);
      stopSpin();
    };
  }, [paint]);

  // positions for the overlay/aria (data-pos CSS still styles the centre card's overlay)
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

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    stopSpin();
    dragging.current = true;
    dragMoved.current = false;
    dragStartX.current = e.clientX;
    dragStartRot.current = rot.current;
    samples.current = [{ t: performance.now(), x: e.clientX }];
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    const dx = e.clientX - dragStartX.current;
    if (Math.abs(dx) > 6 && !dragMoved.current) {
      dragMoved.current = true;
      // capture only once it is a real drag: capturing on press would move the click off the card
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
    }
    const now = performance.now();
    samples.current = [...samples.current.filter((s) => now - s.t < 110), { t: now, x: e.clientX }];
    rot.current = dragStartRot.current - dx / pose.current.step;
    paint();
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    dragging.current = false;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
    const first = samples.current[0];
    const last = samples.current[samples.current.length - 1];
    const dtMs = first && last ? Math.max(1, last.t - first.t) : 1;
    // px per ms at release; a quick flick has a high value, a slow drag ~0
    const v = first && last && performance.now() - last.t < 120 ? (last.x - first.x) / dtMs : 0;
    const momentumCards = -(v * 280) / pose.current.step;             // how far the swipe keeps travelling
    const target = Math.round(rot.current + momentumCards);
    const distance = Math.abs(target - rot.current);
    const duration = Math.min(1400, Math.max(360, 420 + distance * 90 - Math.abs(v) * 60));
    if (distance < 0.02 && Math.abs(rot.current - Math.round(rot.current)) < 0.02) {
      rot.current = Math.round(rot.current);
      paint();
      return;
    }
    spinTo(target, duration);
  };

  // clicks that end a drag must not also pick a card
  const onCardClick = (idx: number, e: React.MouseEvent<HTMLElement>) => {
    if (dragMoved.current) { dragMoved.current = false; return; }
    const target = e.target as Element;
    if (target.closest(".peek-shop-btn")) return;
    goTo(idx);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (!total) return;
    const current = mod(Math.round(rot.current));
    if (event.key === "ArrowRight") { event.preventDefault(); goTo(current + 1); }
    else if (event.key === "ArrowLeft") { event.preventDefault(); goTo(current - 1); }
    else if (event.key === "Home") { event.preventDefault(); goTo(0); }
    else if (event.key === "End") { event.preventDefault(); goTo(total - 1); }
  };

  if (!drops.length) return null;

  return (
    <div
      className="peek-carousel-viewport"
      id="peekViewport"
      ref={viewportRef}
      aria-roledescription="carousel"
      aria-label="Featured drops"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
      tabIndex={0}
    >
      <div className="peek-carousel-track" id="peekTrack" role="list">
        {drops.map((drop, idx) => {
          const pos = positionFor(idx);
          const active = pos === "center";
          return (
            <article
              className="peek-card"
              key={drop.id}
              ref={(el) => { cardRefs.current[idx] = el; }}
              data-index={idx}
              data-pos={pos}
              role="listitem"
              aria-roledescription="slide"
              aria-label={`${idx + 1} of ${total}`}
              aria-hidden={!active}
              style={{ transition: "none" }}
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
                <Link className="peek-shop-btn" href={"/products/" + drop.slug} onClick={(e) => e.stopPropagation()}>
                  View details
                </Link>
              </div>
            </article>
          );
        })}
      </div>

      <div className="peek-controls">
        <button className="peek-nav-btn" id="peekPrev" aria-label="Previous drop" onClick={() => goTo(mod(Math.round(rot.current)) - 1)}>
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
        <button className="peek-nav-btn" id="peekNext" aria-label="Next drop" onClick={() => goTo(mod(Math.round(rot.current)) + 1)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M9 18l6-6-6-6" />
          </svg>
        </button>
      </div>
    </div>
  );
}
