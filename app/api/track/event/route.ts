import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { sendCapi } from "@/lib/capi";
import { sendTikTokEvent } from "@/lib/tiktok";
import { getSettings, envFallback } from "@/lib/settings";
import { getClientIp } from "@/lib/ua";
import { consumeClientTraffic } from "@/lib/client-rate-bucket";
import { rateLimit } from "@/lib/auth";
import { metaEmail, metaExternalId, metaFbc, metaFbcFromClid, metaFbp, metaPhone } from "@/lib/meta-match";
import { safeTrackingUrl } from "@/lib/recovery-client";

export const dynamic = "force-dynamic";
// Receives browser events: logs them and forwards to Meta CAPI with the SAME event_id (dedup).
const EVENTS = ["PageView", "ViewContent", "AddToCart", "InitiateCheckout", "AddPaymentInfo", "Purchase", "Search", "Lead", "client-error"];
const MAX_BYTES = 16 * 1024; // an unbounded body used to be parsed before any check

function cookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i < 1) continue;
    const key = part.slice(0, i).trim();
    if (!key || out[key] !== undefined) continue;
    try { out[key] = decodeURIComponent(part.slice(i + 1).trim()); } catch {}
  }
  return out;
}

export async function POST(req: Request) {
  try {
    const len = Number(req.headers.get("content-length") || 0);
    if (len > MAX_BYTES) return NextResponse.json({ error: "payload too large" }, { status: 413 });
    const ip = getClientIp(req);
    // Shared mobile-carrier IPs can represent many shoppers. This reduces the old
    // limit while keeping headroom; the outbound senders have separate global guards.
    const shared = consumeClientTraffic(ip);
    if (!shared.allowed) return NextResponse.json({ ok: true, throttled: true });
    if (!rateLimit("event:" + ip, 300, 60 * 1000)) {
      // answer 200 anyway: a throttled analytics call must never surface as a console error
      return NextResponse.json({ ok: true, throttled: true });
    }
    const raw = await req.text();
    if (raw.length > MAX_BYTES) return NextResponse.json({ error: "payload too large" }, { status: 413 });
    const body = JSON.parse(raw || "{}");
    const { name, eventId, metaEventId, url, data } = body;
    if (!name) return NextResponse.json({ error: "missing name" }, { status: 400 });
    // only known event names reach the DB, otherwise the table is a free write target
    if (!EVENTS.includes(String(name))) return NextResponse.json({ ok: true, ignored: true });
    const s = envFallback(await getSettings());
    const pixel = s.integrations?.metaPixelId;
    const token = s.integrations?.metaAccessToken;
    const ua = req.headers.get("user-agent") || undefined;
    const SERVER_EVENTS = ["ViewContent", "AddToCart", "InitiateCheckout", "AddPaymentInfo", "Purchase", "Search", "Lead"];
    /* Match data arrives from the browser (localStorage identity cache) but the cookies
       are the source of truth for the identifiers the pixel itself wrote: _fbp is set by
       fbevents.js, _fbc only when an ad click was attributed, sz_uid by our own head
       script. The body values win, cookies fill the gaps — a body that predates a cookie
       (or a beacon that dropped a field) used to send CAPI events with NO match keys. */
    const jar = cookies(req.headers.get("cookie"));
    const fbp = metaFbp(body.fbp) || metaFbp(jar._fbp);
    const fbc = metaFbc(body.fbc) || metaFbc(jar._fbc) || metaFbc(jar.sz_fbc) || metaFbcFromClid(body.fbclid || jar.sz_fbclid);
    const visitorId = metaExternalId(body.uid) || metaExternalId(jar.sz_uid);
    const phone = metaPhone(body.phone);
    const email = metaEmail(body.email);
    const customerName = typeof body.fullName === "string" ? body.fullName.slice(0, 120) : undefined;
    const sourceUrl = typeof url === "string" ? safeTrackingUrl(url) : "";
    let capi: any = { configured: false };
    // Purchase CAPI is sent only from verified order creation, not untrusted browser data.
    if (pixel && token && SERVER_EVENTS.includes(name) && name !== "Purchase") {
      capi = await sendCapi({
        eventName: name, eventId: eventId || `srv_${Date.now().toString(36)}`,
        eventSourceUrl: sourceUrl || undefined,
        userData: { clientIp: ip, userAgent: ua, fbp, fbc, visitorId, phone, email, name: customerName },
        customData: data ? { currency: data.currency || "BDT", value: data.value, content_type: data.content_type, content_ids: data.content_ids, contents: data.contents, search_string: data.search_string } : undefined,
      });
    }
    // Same event_id again → TikTok collapses the browser pixel copy and this one.
    let tiktok: any = { configured: false };
    if (SERVER_EVENTS.includes(name)) {
      tiktok = await sendTikTokEvent({
        // our funnel names are already TikTok's standard names (Purchase, not CompletePayment)
        event: name, eventId: eventId || `srv_${Date.now().toString(36)}`,
        eventSourceUrl: sourceUrl || undefined,
        userData: { clientIp: ip, userAgent: ua, phone, email, externalId: phone || visitorId },
        properties: data ? { currency: data.currency || "BDT", value: data.value, content_type: data.content_type, contents: Array.isArray(data.contents) ? data.contents.map((c: any) => ({ content_id: String(c?.id ?? c?.content_id ?? ""), content_type: c?.content_type || data.content_type || "product", price: c?.item_price ?? c?.price, quantity: c?.quantity ?? 1 })) : undefined, query: data.query } : undefined,
      });
    }
    /* payload keeps the event data the analytics funnel reads (sid, contents, …); the
       CAPI match keys ride along under `_matchKeys` so admin can see what the server
       actually sent for this event without a second table. */
    const payload = JSON.stringify({ ...(data && typeof data === "object" && !Array.isArray(data) ? data : { value: data }), _matchKeys: capi.matchKeys || [] });
    /* Log the browser Purchase under the id the PIXEL actually used (metaEventId = order
       code), not the checkout eid this beacon carries for TikTok/GA. The reconcile page
       compares browser ids against the server's CAPI ids to spot dedup failures; logging
       eid made every healthy order look like a pixel-only double-count. */
    const loggedEventId = name === "Purchase" && typeof metaEventId === "string" && metaEventId ? metaEventId : eventId;
    await db.trackingEvent.create({ data: { name, eventId: loggedEventId || null, source: "browser", payload, ok: (capi.configured ? !!capi.ok : true) && (tiktok.configured ? !!tiktok.ok : true), error: capi.error || tiktok.error || null } }).catch(() => {});
    return NextResponse.json({ ok: true, capi, tiktok });
  } catch { return NextResponse.json({ ok: false }, { status: 200 }); }
}
