import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { rateLimit } from "@/lib/auth";
import { getClientIp } from "@/lib/ua";
import { getSettings } from "@/lib/settings";
import { issueSpinCoupon, spinCode } from "@/lib/spin-wheel";

export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  try {
    // Do not let a third-party page silently issue rewards with a cross-site form.
    if (req.headers.get("sec-fetch-site") === "cross-site" || !req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
      return NextResponse.json({ error: "Invalid request" }, { status: 403 });
    }
    const ip = getClientIp(req);
    if (!rateLimit("spin-burst:" + ip, 100, 10 * 60_000) || !rateLimit("spin-hour:" + ip, 400, 60 * 60_000)) {
      return NextResponse.json({ error: "Too many attempts. Please try again later." }, { status: 429 });
    }
    const body = await req.json();
    if (typeof body?.browserId !== "string" || !spinCode(body.browserId)) {
      return NextResponse.json({ error: "Invalid spin session" }, { status: 400 });
    }
    // Read live settings on every request: a cached storefront cannot issue new
    // coupons after the switch is turned off. Existing results can be recovered.
    const settings = await getSettings(true);
    const existing = await db.coupon.findUnique({ where: { code: spinCode(body.browserId)! } });
    if (!existing && settings.spinWheel?.enabled !== true) {
      return NextResponse.json({ error: "The spin wheel is currently unavailable." }, { status: 403 });
    }
    const coupon = existing || await issueSpinCoupon(db.coupon, body.browserId);
    const noDiscount = coupon.value === 0;
    return NextResponse.json({ code: noDiscount ? null : coupon.code, percent: coupon.value, expiresAt: coupon.endsAt?.toISOString(), cap: coupon.maxDiscount, used: !noDiscount && (!coupon.active || coupon.usedCount >= 1) }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Unable to spin right now. Please try again." }, { status: 500 });
  }
}
