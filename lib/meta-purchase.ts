import crypto from "crypto";
import { db } from "./db";
import { sendCapi } from "./capi";
import { metaPixelBlockMessage, metaPixelBlockReason } from "./meta-guard";

/** Keep attribution URLs useful without sending query strings, fragments or credentials. */
export function safePurchaseSourceUrl(value?: string): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
    return url.origin + url.pathname;
  } catch { return undefined; }
}

/* One lease per order across app instances. Failures can retry on a checkout retry;
   no background worker exists. A timeout after Meta accepted a request is ambiguous,
   so a later retry uses the identical event ID and relies on Meta deduplication. */
export async function sendOrderPurchase(orderId: number, context: { ip?: string; userAgent?: string; url?: string; host?: string; existingOnly?: boolean } = {}) {
  /* A checkout completed on localhost or on a preview deployment is a real order in this
     database but must never become a conversion in the live dataset: Meta keeps it, Ads
     Manager counts it, and no order here can explain the number. Skip BEFORE the delivery
     claim, so nothing is marked as "already sent" by a test run. */
  const blocked = metaPixelBlockReason({ host: context.host, vercelEnv: process.env.VERCEL_ENV });
  if (blocked) {
    const message = metaPixelBlockMessage(blocked, context.host);
    await db.trackingEvent.create({ data: { name: "Purchase", eventId: null, source: "capi", payload: JSON.stringify({ skipped: blocked, host: context.host || null }), ok: false, error: message } }).catch(() => {});
    console.info(`[meta-purchase] order ${orderId}: ${message}`);
    return { ok: false, skipped: true, reason: blocked };
  }
  const token = crypto.randomUUID();
  const now = new Date();
  // Never backfill legacy orders on a reused checkout: they may already have been sent
  // with a different event ID before this feature was deployed.
  if (context.existingOnly) {
    if (!await db.metaPurchaseDelivery.findUnique({ where: { orderId } })) return { ok: false, skipped: true };
  } else {
    try {
      await db.metaPurchaseDelivery.upsert({ where: { orderId }, create: { orderId }, update: {} });
    } catch (e: any) {
      // Some Prisma adapters implement upsert as read-then-insert; a concurrent
      // creator may win the unique key race. The existing row is safe to claim.
      if (e?.code !== "P2002") throw e;
    }
  }
  const claim = await db.metaPurchaseDelivery.updateMany({
    where: { orderId, sentAt: null, OR: [{ claimedAt: null }, { claimedAt: { lt: new Date(now.getTime() - 2 * 60_000) } }] },
    data: { claimToken: token, claimedAt: now },
  });
  if (!claim.count) return { ok: false, skipped: true };
  try {
    const order = await db.order.findUnique({ where: { id: orderId }, include: { items: true } });
    if (!order) return { ok: false, skipped: false };
    let attribution: Record<string, string> = {};
    try { const parsed = JSON.parse(order.attribution || "{}"); if (parsed && typeof parsed === "object") attribution = parsed; } catch {}
    const result = await sendCapi({
      eventName: "Purchase", eventId: order.code, apiVersion: "v26.0", requireReceipt: true,
      eventSourceUrl: safePurchaseSourceUrl(context.url),
      /* The order carries the phone/email/name the shopper typed, the ids the browser
         stored at checkout (fbp/fbc) and the anonymous visitor id that also drove the
         pixel's advanced matching — so the verified order joins the same Meta profile as
         the AddToCart/InitiateCheckout events that preceded it. */
      userData: { phone: order.phone, email: order.email || undefined, name: order.name,
        clientIp: order.ip || context.ip, userAgent: context.userAgent, externalId: order.phone,
        visitorId: typeof attribution.uid === "string" ? attribution.uid : undefined,
        fbclid: typeof attribution.fbclid === "string" ? attribution.fbclid : undefined,
        fbp: typeof attribution.fbp === "string" ? attribution.fbp : undefined,
        fbc: typeof attribution.fbc === "string" ? attribution.fbc : undefined },
      customData: { currency: "BDT", value: order.total, order_id: order.code, content_type: "product",
        num_items: order.items.reduce((n, item) => n + item.qty, 0),
        content_ids: order.items.filter((item) => item.productId != null).map((item) => String(item.productId)),
        contents: order.items.filter((item) => item.productId != null).map((item) => ({ id: String(item.productId), quantity: item.qty, item_price: item.price })) },
    });
    if (result.ok) {
      console.info(`[meta-purchase] ${order.code}: Meta confirmed one event`);
      await db.metaPurchaseDelivery.updateMany({ where: { orderId, claimToken: token, sentAt: null }, data: { sentAt: new Date(), claimToken: null, claimedAt: null } });
    } else {
      console.warn(`[meta-purchase] ${order.code}: Meta did not confirm delivery; a checkout retry may retry`);
    }
    return { ok: result.ok, skipped: false };
  } finally {
    // If the process is killed, the lease expires; do not leave a failed attempt marked sent.
    await db.metaPurchaseDelivery.updateMany({ where: { orderId, claimToken: token, sentAt: null }, data: { claimToken: null, claimedAt: null } }).catch(() => {});
  }
}
