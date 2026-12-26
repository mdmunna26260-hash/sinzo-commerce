import { NextResponse } from "next/server";
import { requirePerm } from "@/lib/admin-guard";
import { sendCapi } from "@/lib/capi";
import { sendTikTokEvent } from "@/lib/tiktok";
import { getSettings, envFallback } from "@/lib/settings";
export const dynamic = "force-dynamic";
/* Sends a real Purchase to Meta CAPI / TikTok Events API, using the configured Test Event
   Code so it lands in Events Manager's "Test Events" tab.

   A test code is now REQUIRED. Without one, Meta and TikTok record the event as a genuine
   conversion: every click of this button added a Purchase to Ads Manager that has no order
   behind it, which is one of the reasons Ads Manager showed more purchases than the
   dashboard (see /admin/tracking/reconcile). */
export async function POST(req: Request) {
  const g = await requirePerm("tracking", req);
  if ("res" in g) return g.res;
  const body = await req.json().catch(() => ({}));
  const s = envFallback(await getSettings());
  const platform = body?.platform === "tiktok" ? "tiktok" : "meta";
  const testCode = platform === "tiktok" ? s.integrations?.tiktokTestEventCode : s.integrations?.metaTestEventCode;
  if (!String(testCode || "").trim()) {
    return NextResponse.json({
      configured: true,
      testCodeMissing: true,
      error: `Add a Test Event Code first (Settings → ${platform === "tiktok" ? "TikTok" : "Meta"}). Without it ${platform === "tiktok" ? "TikTok" : "Meta"} stores this as a REAL purchase and your Ads Manager purchase count grows with every test.`,
    }, { status: 400 });
  }
  if (platform === "tiktok") {
    const r = await sendTikTokEvent({
      event: "Purchase", eventId: "test_" + Date.now().toString(36),
      eventSourceUrl: req.headers.get("referer") || undefined,
      userData: {
        phone: "01876543210",
        clientIp: "103.108.144.10",
        userAgent: req.headers.get("user-agent") || "Mozilla/5.0 (compatible; SINZO-test/1.0)",
      },
      properties: { currency: "BDT", value: 1000, content_type: "product", contents: [{ content_id: "test", content_type: "product", price: 1000, quantity: 1 }] },
    });
    return NextResponse.json(r, { status: r.configured ? (r.ok ? 200 : 502) : 400 });
  }
  const r = await sendCapi({
    eventName: "Purchase", eventId: "test_" + Date.now().toString(36),
    userData: {
      // Meta requires (and recommends) customer-information params —
      // without any, the API rejects with "Invalid parameter" (subcode 2804050).
      // All of them, so a single test proves the whole matching path (the phone is
      // normalised to +880 by lib/meta-match.ts before hashing).
      phone: "01876543210",
      email: "test@example.com",
      name: "Sinzo Test",
      clientIp: "103.108.144.10",
      userAgent: req.headers.get("user-agent") || "Mozilla/5.0 (compatible; SINZO-test/1.0)",
    },
    customData: { currency: "BDT", value: 1000, content_type: "product", contents: [{ id: "test", quantity: 1, item_price: 1000 }] },
  });
  return NextResponse.json(r, { status: r.configured ? (r.ok ? 200 : 502) : 400 });
}
