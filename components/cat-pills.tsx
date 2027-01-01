"use client";
import { useLayoutEffect, useRef, useState } from "react";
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

  return (
    <nav ref={navRef} className="cat-pills cat-pills-glide" aria-label="Product categories">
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
