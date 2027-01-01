"use client";

import Link from "next/link";
import SmartImg from "@/components/smart-img";
import type { FeaturedDrop } from "@/lib/featured-drops";
import PeekWheel from "@/components/home/peek-wheel";

/* Featured Drops — the shared peeking-card wheel (components/home/peek-wheel.tsx) with product
   content: badge, photo, and the centre card's title, price and "View details" overlay. */
export default function FeaturedDropsCarousel({ drops }: { drops: FeaturedDrop[] }) {
  return (
    <PeekWheel
      items={drops}
      label="Featured drops"
      itemLabel="drop"
      renderCard={(drop, idx) => (
        <>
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
        </>
      )}
    />
  );
}
