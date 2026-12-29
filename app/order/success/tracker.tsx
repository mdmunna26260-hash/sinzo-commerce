"use client";
import { useEffect } from "react";
import { trackEvent, setTrackingEmail, setTrackingName, setTrackingPhone } from "@/components/store";

/* Meta uses the verified order code; TikTok retains its original checkout event ID. */
export default function PurchaseTracker({ eid, orderId, metaEventId, pixelBlocked, total, items, num, phone, email, name }: { eid: string; orderId: string; metaEventId: string | null; pixelBlocked?: boolean; total: number; items: { id: string; quantity: number; item_price: number }[]; num: number; phone?: string; email?: string; name?: string }) {
  useEffect(() => {
    if (!eid) return;
    /* Advanced matching: the order we just created carries the shopper's phone, email and
       name. Caching all three means this Purchase AND every later AddToCart/ViewContent
       in this browser reach Meta with em/ph/fn/ln instead of just fbp + IP. */
    if (phone) setTrackingPhone(phone);
    if (email) setTrackingEmail(email);
    if (name) setTrackingName(name);
    try {
      const key = "sz_purchase_" + eid; // legacy guard
      const orderKey = "sz_purchase_order_" + orderId;
      if (sessionStorage.getItem(orderKey) || sessionStorage.getItem(key)) return;
      sessionStorage.setItem(orderKey, "1");
      sessionStorage.setItem(key, "1");
    } catch {}
    trackEvent("Purchase", {
      value: total, currency: "BDT", order_id: orderId,
      content_ids: items.map((item) => item.id), content_type: "product",
      contents: items,
      num_items: num,
    }, { eventId: eid, metaEventId: metaEventId || undefined, skipMeta: pixelBlocked || !metaEventId });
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
