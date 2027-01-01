"use client";

import PeekWheel from "@/components/home/peek-wheel";

export type WheelReview = { id: number; name: string; rating: number; text: string; product: { title: string } };

/* Customer reviews on the same wheel as Featured Drops. Long reviews are cut so every card
   fits the fixed card height; the full text is not shown on the homepage. */
const MAX_TEXT = 200;

export default function ReviewWheel({ reviews }: { reviews: WheelReview[] }) {
  return (
    <PeekWheel
      items={reviews}
      label="Customer reviews"
      itemLabel="review"
      cardClassName="peek-card--review"
      renderCard={(r) => {
        const rating = Math.max(0, Math.min(5, Math.round(r.rating)));
        const text = r.text.length > MAX_TEXT ? r.text.slice(0, MAX_TEXT).trimEnd() + "…" : r.text;
        return (
          <div className="review-card">
            <span className="review-mark" aria-hidden="true">“</span>
            <span className="review-stars" role="img" aria-label={`${rating} out of 5 stars`}>{"★".repeat(rating)}{"☆".repeat(5 - rating)}</span>
            <p>{text}</p>
            <div className="review-who">{r.name || "Customer"} — {(r.product?.title || "SINZO").slice(0, 24)}…</div>
          </div>
        );
      }}
    />
  );
}
