/* "Meta says 20 purchases, my dashboard says 14." — the reconciliation maths, in one
   pure function so it can be tested without a database or a Meta account.

   Why the two numbers legitimately differ (and how to tell WHICH reason it is):

   1. **Two deployments, one pixel.** This shop runs a VPS storefront and a Vercel
      deployment, and each admin panel isolates its own orders (`Order.channel`, see
      lib/deploy-channel.ts). Both deployments send Purchase to the same Pixel/Dataset.
      Meta counts both, each panel counts one. → the per-channel split.
   2. **Attribution vs creation date.** Meta reports a purchase against the ad
      click/view it credits, and its reporting time zone may differ from Asia/Dhaka.
      → compare day by day in the store's own calendar.
   3. **Meta never forgets.** A Purchase that was accepted stays counted even after the
      order is cancelled or returned here. → the cancelled column.
   4. **Two ids for one order.** If the browser pixel and the server send DIFFERENT
      event ids, Meta cannot dedupe them and counts two purchases. → `pixelOnlyEventIds`.
   5. **Manual test events.** "Send Test Event" without a Test Event Code is a genuine
      Purchase in the dataset. → `orphanEventIds` (ids that match no order here).
   6. Orders that never reached Meta make Meta's number LOWER → `ordersWithoutEvent`.
*/

import { dhakaDateKey } from "./dhaka-time";

export type ReconcileOrder = { code: string; channel?: string | null; status: string; createdAt: Date };
export type ReconcileEvent = { eventId: string | null; createdAt: Date };

export type ReconcileDay = {
  date: string; // Asia/Dhaka YYYY-MM-DD
  orders: number;
  ownChannel: number;
  otherChannel: number;
  cancelled: number;
  purchaseEvents: number; // distinct ids the SERVER sent and Meta accepted
  orphanEvents: number; // …of those, ids that match no order in this database
};

export type ReconcileResult = {
  days: ReconcileDay[];
  totals: {
    orders: number;
    ownChannel: number;
    otherChannel: number;
    cancelled: number;
    /** Distinct Purchase event ids the server sent and Meta accepted. */
    purchaseEvents: number;
    /** Of those, ids that match an order created here (counted once, correctly). */
    matchedEvents: number;
    /** Ids Meta counts that this database cannot name: test events, another shop, legacy ids. */
    orphanEvents: number;
    /** Browser-pixel ids the server never sent for any order → Meta may count these twice. */
    pixelOnlyEvents: number;
    /** Orders whose Purchase never reached Meta (Meta under-counts these). */
    ordersWithoutEvent: number;
    /** The same id sent repeatedly — Meta dedupes them, useful only to spot retries. */
    repeatedEventIds: number;
  };
  channels: { channel: string; orders: number }[];
  orphanEventIds: string[];
  pixelOnlyEventIds: string[];
  ordersWithoutEvent: string[];
  repeatedEventIds: { eventId: string; sends: number }[];
};

const CANCELLED = new Set(["CANCELLED", "RETURNED"]);

export function reconcileMetaPurchases(input: {
  orders: ReconcileOrder[];
  /** CAPI Purchase rows Meta accepted (source "capi", ok) — the server's side. */
  serverEvents: ReconcileEvent[];
  /** Browser pixel Purchase rows (source "browser") — what the pixel fired. */
  browserEvents?: ReconcileEvent[];
  ownChannel: string;
  days: string[];
}): ReconcileResult {
  const { orders, serverEvents, ownChannel, days } = input;
  const browserEvents = input.browserEvents || [];
  const wanted = new Set(days);
  const byDay = new Map<string, ReconcileDay>(days.map((d) => [d, { date: d, orders: 0, ownChannel: 0, otherChannel: 0, cancelled: 0, purchaseEvents: 0, orphanEvents: 0 }]));
  const orderCodes = new Set(orders.map((o) => o.code));
  const channels = new Map<string, number>();

  for (const order of orders) {
    const channel = order.channel || "vps";
    channels.set(channel, (channels.get(channel) || 0) + 1);
    const key = dhakaDateKey(order.createdAt);
    const day = byDay.get(key);
    if (!day || !wanted.has(key)) continue;
    day.orders += 1;
    if (channel === ownChannel) day.ownChannel += 1;
    else day.otherChannel += 1;
    if (CANCELLED.has(order.status)) day.cancelled += 1;
  }

  const sends = new Map<string, number>();
  const idsByDay = new Map<string, Set<string>>();
  for (const evt of serverEvents) {
    const id = (evt.eventId || "").trim();
    if (!id) continue;
    sends.set(id, (sends.get(id) || 0) + 1);
    const key = dhakaDateKey(evt.createdAt);
    if (!wanted.has(key)) continue;
    if (!idsByDay.has(key)) idsByDay.set(key, new Set());
    idsByDay.get(key)!.add(id);
  }
  const serverIds = [...sends.keys()];
  const orphanEventIds = serverIds.filter((id) => !orderCodes.has(id));
  const matchedIds = serverIds.filter((id) => orderCodes.has(id));

  for (const [key, ids] of idsByDay) {
    const day = byDay.get(key)!;
    day.purchaseEvents = ids.size;
    for (const id of ids) if (!orderCodes.has(id)) day.orphanEvents += 1;
  }

  /* Browser ids that the server never used for any order: the pixel and CAPI disagreed,
     so Meta has two Purchase events for one sale. Legacy orders are the usual reason
     (the success page used the checkout `eid` on the pixel, the order code on the server). */
  const serverIdSet = new Set(serverIds);
  const pixelOnlyEventIds = [...new Set(browserEvents.map((e) => (e.eventId || "").trim()).filter(Boolean))]
    .filter((id) => !serverIdSet.has(id) && !orderCodes.has(id));

  const ordersWithoutEvent = orders
    .filter((o) => !serverIdSet.has(o.code) && !pixelOnlyEventIds.some((id) => id.includes(o.code)))
    .map((o) => o.code);

  const repeatedEventIds = [...sends.entries()].filter(([, n]) => n > 1).map(([eventId, n]) => ({ eventId, sends: n }));

  return {
    days: days.map((d) => byDay.get(d)!),
    totals: {
      orders: orders.length,
      ownChannel: orders.filter((o) => (o.channel || "vps") === ownChannel).length,
      otherChannel: orders.filter((o) => (o.channel || "vps") !== ownChannel).length,
      cancelled: orders.filter((o) => CANCELLED.has(o.status)).length,
      purchaseEvents: serverIds.length,
      matchedEvents: matchedIds.length,
      orphanEvents: orphanEventIds.length,
      pixelOnlyEvents: pixelOnlyEventIds.length,
      ordersWithoutEvent: ordersWithoutEvent.length,
      repeatedEventIds: repeatedEventIds.length,
    },
    channels: [...channels.entries()].map(([channel, n]) => ({ channel, orders: n })).sort((a, b) => b.orders - a.orders),
    orphanEventIds: orphanEventIds.slice(0, 25),
    pixelOnlyEventIds: pixelOnlyEventIds.slice(0, 25),
    ordersWithoutEvent: ordersWithoutEvent.slice(0, 25),
    repeatedEventIds: repeatedEventIds.slice(0, 25),
  };
}
