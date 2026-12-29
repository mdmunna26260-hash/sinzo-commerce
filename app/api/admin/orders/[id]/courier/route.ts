import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requirePerm } from "@/lib/admin-guard";
import { isCourierAccount } from "@/lib/courier-account";
import { bookCourierOrder } from "@/lib/courier-booking";
import { syncOrderCourier } from "@/lib/courier-tracking";
import { logAudit } from "@/lib/auth";
import { emailCustomerStatus } from "@/lib/notify";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
export async function POST(req: Request, props: Ctx) {
  const params = await props.params;
  const g = await requirePerm("orders", req);
  if ("res" in g) return g.res;
  const id = Number(params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: "Invalid order ID" }, { status: 400 });
  const raw = await req.text();
  let body: any = {};
  if (raw) { try { body = JSON.parse(raw); } catch { return NextResponse.json({ error: "Invalid payload" }, { status: 400 }); } }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  const account = body.account === undefined ? "primary" : body.account;
  if (!isCourierAccount(account)) return NextResponse.json({ error: "Invalid Steadfast account" }, { status: 400 });
  const r = await bookCourierOrder(id, account);
  if (r.ok && r.data?.consignment_id && "order" in r && r.order) {
    const order = r.order;
    await logAudit(g.user.email, "COURIER_SENT", `${order.code} → Steadfast ${account} consignment ${r.data.consignment_id} tracking ${r.data.tracking_code || "-"}`);
    if (order.email) {
      emailCustomerStatus(order.email, order.name, { code: order.code, total: order.total, area: order.area, courierName: "Steadfast" }, "in_review").catch(() => {});
    }
    return NextResponse.json({ ok: true, account, consignment: r.data });
  }
  return NextResponse.json({ ok: false, configured: r.configured, error: r.error }, { status: r.configured ? 502 : 400 });
}
/* Refresh one order from Steadfast. All of the work — the trail, the delivered → DELIVERED
   stock mutation, the return-received → RETURNED restoration and the customer emails — now
   lives in lib/courier-tracking so the admin button, the storefront and the cron sync cannot
   disagree about what a status means. */
export async function GET(req: Request, props: Ctx) {
  const params = await props.params;
  const g = await requirePerm("orders", req);
  if ("res" in g) return g.res;
  const id = Number(params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: "Invalid order ID" }, { status: 400 });
  const order = await db.order.findUnique({ where: { id } });
  if (!order) return NextResponse.json({ error: "Order not found" }, { status: 404 });
  if (!order.courierConsignmentId && !order.courierStatus) return NextResponse.json({ error: "No courier consignment on this order" }, { status: 400 });
  const r = await syncOrderCourier(order, g.user.email);
  if (!r.ok) return NextResponse.json({ ok: false, configured: r.configured, error: r.error }, { status: r.configured ? 502 : 400 });
  // `data` keeps the old shape for anything that reads delivery_status directly.
  return NextResponse.json({
    ok: true, changed: r.changed, orderStatus: r.orderStatus, live: r.live,
    data: r.live?.raw ? { status: 200, delivery_status: r.live.raw } : undefined,
  });
}
