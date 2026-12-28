import { NextResponse } from "next/server";
import { isCronRequest } from "@/lib/cron-auth";
import { rateLimit } from "@/lib/auth";
import { syncOpenCourierOrders } from "@/lib/courier-tracking";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const headers = { "Cache-Control": "private, no-store, max-age=0" };

/* Scheduled courier status sync — the only thing that writes Steadfast's answer onto orders
   on a schedule. Before this, courierStatus only moved when an admin happened to open an
   order and press "Refresh courier status", so /track, the customer emails, the courier
   report and the DELIVERED stock deduction all drifted behind the real parcel.

   Scheduler-only: `Authorization: Bearer <CRON_SECRET>` (see lib/cron-auth). The admin
   button uses POST /api/admin/courier-sync instead, so a signed-in session can never reach
   this path and this path can never be driven by a browser cookie. */
export async function GET(req: Request) {
  if (!isCronRequest(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
  if (!rateLimit("courier-sync:cron", 6, 60 * 1000)) {
    return NextResponse.json({ ok: false, error: "Sync already running — try again in a minute." }, { status: 429, headers });
  }
  try {
    const result = await syncOpenCourierOrders({ limit: 10, actor: "cron" });
    return NextResponse.json(result, { headers });
  } catch {
    return NextResponse.json({ ok: false, error: "Courier sync failed. Check Settings → Courier and the server log." }, { status: 500, headers });
  }
}
