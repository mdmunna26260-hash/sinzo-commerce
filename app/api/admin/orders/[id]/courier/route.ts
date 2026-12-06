import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requirePerm } from "@/lib/admin-guard";
import { checkStatusByConsignment } from "@/lib/steadfast";
import { isCourierAccount } from "@/lib/courier-account";
import { bookCourierOrder, bookedCourierAccount } from "@/lib/courier-booking";
import { logAudit } from "@/lib/auth";
import { emailCustomerStatus } from "@/lib/notify";
import { updateOrder } from "@/lib/order-mutations";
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
export async function GET(req: Request, props: Ctx) {
  const params = await props.params;
  const g = await requirePerm("orders", req);
  if ("res" in g) return g.res;
  const id = Number(params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: "Invalid order ID" }, { status: 400 });
  const { ensureExtraTables } = await import("@/lib/db-ensure");
  await ensureExtraTables().catch(() => {});
  const order = await db.order.findUnique({ where: { id } });
  if (!order?.courierConsignmentId) return NextResponse.json({ error: "No courier consignment on this order" }, { status: 400 });
  const beforeStatus = order.courierStatus;
  const r = await checkStatusByConsignment(order.courierConsignmentId, await bookedCourierAccount(id, order.courierName));
  if (r.ok) {
    // Keep the original tracking code when status responses omit it.
    let previous: any = {}; try { previous = JSON.parse(order.courierTracking || "{}"); } catch {}
    const tracking = JSON.stringify({ ...previous, ...r.data, tracking_code: r.data?.tracking_code || previous.tracking_code });
    const newStatus = r.data?.delivery_status || order.courierStatus;
    if (r.data?.delivery_status === "delivered" && !["CANCELLED", "RETURNED"].includes(order.status)) {
      // Same atomic status + inventory mutation as manual/bulk delivery. Do not
      // undo an admin's later return because a courier still reports delivered.
      try {
        await updateOrder(order.id, { courierStatus: newStatus, courierTracking: tracking, status: "DELIVERED", paymentStatus: "PAID" }, g.user.email);
      } catch {
        return NextResponse.json({ ok: false, error: "Delivery stock sync failed. Please retry." }, { status: 409 });
      }
    } else {
      await db.order.update({ where: { id: order.id }, data: { courierStatus: newStatus, courierTracking: tracking } });
    }
    // customer email on rider pickup / in transit (only on transition, never repeats)
    if (order.email && newStatus && beforeStatus !== newStatus && ["picked_up", "in_transit"].includes(String(newStatus))) {
      emailCustomerStatus(order.email, order.name, { code: order.code, total: order.total, area: order.area, courierName: order.courierName }, "rider").catch(() => {});
    }
    if (r.data?.delivery_status === "cancelled" && beforeStatus !== "cancelled") {
      await logAudit(g.user.email, "COURIER_STATUS", `${order.code}: ${beforeStatus} → cancelled (Steadfast)`);
    }
  }
  return NextResponse.json({ ok: r.ok, configured: r.configured, data: r.data, error: r.error }, { status: r.ok ? 200 : r.configured ? 502 : 400 });
}
