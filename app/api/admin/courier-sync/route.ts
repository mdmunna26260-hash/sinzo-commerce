import { NextResponse } from "next/server";
import { requirePerm } from "@/lib/admin-guard";
import { rateLimit } from "@/lib/auth";
import { syncOpenCourierOrders } from "@/lib/courier-tracking";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const headers = { "Cache-Control": "private, no-store, max-age=0" };

/* "Sync courier status" from the admin order list: the same batch the scheduler runs, on
   demand. Permission-gated, and limited so a queue full of impatient clicks cannot spend the
   courier's request allowance. */
export async function POST(req: Request) {
  const g = await requirePerm("orders", req);
  if ("res" in g) return g.res;
  if (!rateLimit("courier-sync:" + g.user.email, 6, 60 * 1000)) {
    return NextResponse.json({ ok: false, error: "Sync already running — try again in a minute." }, { status: 429, headers });
  }
  let limit = 10;
  try {
    const body = await req.json();
    if (Number.isSafeInteger(body?.limit)) limit = Math.min(Math.max(Number(body.limit), 1), 25);
  } catch { /* no body — default batch size */ }
  try {
    const result = await syncOpenCourierOrders({ limit, actor: g.user.email });
    return NextResponse.json(result, { headers });
  } catch {
    return NextResponse.json({ ok: false, error: "Courier sync failed. Check Settings → Courier and the server log." }, { status: 500, headers });
  }
}
