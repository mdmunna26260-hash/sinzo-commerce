"use client";
import { useEffect } from "react";
import { trackEvent, setTrackingPhone, enhancePixelMatch } from "@/components/store";

/* Meta uses the verified order code; TikTok retains its original checkout event ID. */
export default function PurchaseTracker({ eid, orderId, metaEventId, total, items, num, phone }: { eid: string; orderId: string; metaEventId: string; total: number; items: { id: string; quantity: number; item_price: number }[]; num: number; phone?: string }) {
  useEffect(() => {
    if (!eid) return;
    // advanced matching: known order phone → this Purchase gets ph + external_id
    if (phone) { setTrackingPhone(phone); enhancePixelMatch(phone); }
    try {
      const key = "sz_purchase_" + eid;
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch {}
    trackEvent("Purchase", {
      value: total, currency: "BDT", order_id: orderId,
      content_ids: items.map((item) => item.id), content_type: "product",
      contents: items,
      num_items: num,
    }, { eventId: eid, metaEventId });
    // strip eid so a manual refresh cannot refire (event_id dedup would also catch it)
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete("eid");
      window.history.replaceState({}, "", u.toString());
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
