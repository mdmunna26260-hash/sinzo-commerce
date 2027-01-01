"use client";
import { useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import Link from "next/link";
import { tick } from "./haptics";

export type CatPillItem = { key: string; href: string; label: string; count: number | null };

/* Category pill row with a gliding active pill. The pill is a separate element that
   slides (transform + width) to whichever pill is active. Clicking a pill moves it
   immediately (optimistic) and fires a haptic detent; the Link then loads the real page,
   whose server-rendered `activeKey` stays the source of truth. */
export default function CatPills({ items, activeKey }: { items: CatPillItem[]; activeKey: string }) {
  const [selected, setSelected] = useState(activeKey);
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null);
  const navRef = useRef<HTMLElement | null>(null);
  const itemRefs = useRef(new Map<string, HTMLAnchorElement>());
  // Mouse drag-to-scroll (PC). Touch already swipes natively, so only mouse input is handled here.
  const drag = useRef<{ x: number; left: number; active: boolean; moved: boolean }>({ x: 0, left: 0, active: false, moved: false });

  // follow server-side changes (e.g. back/forward navigation)
  useLayoutEffect(() => { setSelected(activeKey); }, [activeKey]);

  useLayoutEffect(() => {
    const measure = () => {
      const el = itemRefs.current.get(selected);
      const nav = navRef.current;
      if (!el || !nav) return;
      setPill({ x: el.offsetLeft, w: el.offsetWidth });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [selected, items.length]);

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    const nav = navRef.current;
    if (e.pointerType !== "mouse" || e.button !== 0 || !nav) return;
    drag.current = { x: e.clientX, left: nav.scrollLeft, active: true, moved: false };
  };
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const nav = navRef.current;
    const d = drag.current;
    if (!nav || !d.active) return;
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) > 4) { d.moved = true; nav.classList.add("is-dragging"); }
    if (d.moved) nav.scrollLeft = d.left - dx;
  };
  const endDrag = () => {
    const nav = navRef.current;
    drag.current.active = false;
    if (nav) nav.classList.remove("is-dragging");
  };
  // A drag must not follow the link under the pointer when released.
  const onClickCapture = (e: MouseEvent<HTMLElement>) => {
    if (drag.current.moved) { e.preventDefault(); e.stopPropagation(); drag.current.moved = false; }
  };

  return (
    <nav
      ref={navRef}
      className="cat-pills cat-pills-glide"
      aria-label="Product categories"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerLeave={endDrag}
      onPointerCancel={endDrag}
      onClickCapture={onClickCapture}
    >
      {pill && <span className="cat-pill-glider" aria-hidden="true" style={{ transform: `translateX(${pill.x}px)`, width: pill.w }} />}
      {items.map((item) => {
        const active = item.key === selected;
        return (
          <Link
            key={item.key}
            ref={(el) => { if (el) itemRefs.current.set(item.key, el); else itemRefs.current.delete(item.key); }}
            className={"cat-pill" + (active ? " active" : "")}
            href={item.href}
            aria-current={active ? "page" : undefined}
            onClick={() => { if (item.key !== selected) { setSelected(item.key); tick(); } }}
          >
            <span>{item.label}</span>
            {item.count != null && <span className="cat-pill-count">{item.count}</span>}
          </Link>
        );
      })}
    </nav>
  );
}
