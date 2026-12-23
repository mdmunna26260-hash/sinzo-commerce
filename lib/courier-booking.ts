import { db } from "./db";
import { createConsignment } from "./steadfast";
import { accountFromClaim, CourierAccount, courierAccountLabel, isCourierAccount } from "./courier-account";

/* A unique Setting key is a durable cross-instance claim, without a schema migration.
   Never expire it automatically: a timeout, process crash, or failed DB write after
   the courier call may mean Steadfast accepted the invoice. Reconcile manually first. */
export async function bookedCourierAccount(id: number, courierName?: string | null): Promise<CourierAccount> {
  const row = await db.setting.findUnique({ where: { key: `security.courier-booking.${id}` }, select: { value: true } });
  const account = accountFromClaim(row?.value);
  // A labelled booking must agree with its claim. Legacy unlabelled parcels
  // remain Account 1, but a lost Account 2/3 claim must never fall back to 1.
  const labelled: CourierAccount | null = courierName === "Steadfast (Account 1)" ? "primary"
    : courierName === "Steadfast (Account 2)" ? "secondary" : courierName === "Steadfast (Account 3)" ? "tertiary" : null;
  if (labelled && labelled !== account) throw new Error("Courier account record missing or inconsistent; reconcile before tracking.");
  return account;
}

export async function bookCourierOrder(id: number, account: CourierAccount = "primary") {
  if (!isCourierAccount(account)) return { ok: false, configured: false, error: "Invalid Steadfast account" };
  const key = `security.courier-booking.${id}`;
  try {
    await db.setting.create({ data: { key, value: JSON.stringify({ startedAt: new Date().toISOString(), account }) } });
  } catch (e: any) {
    if (e?.code === "P2002") return { ok: false, configured: true, error: "Booking already attempted or in progress. Check the original Steadfast account by order invoice before retrying; contact an administrator to reconcile the booking." };
    throw e;
  }
  let calledCourier = false;
  try {
    // Re-read after acquiring the claim; single and bulk always use the same path.
    const order = await db.order.findUnique({ where: { id }, include: { items: true, payments: { select: { amount: true, kind: true } } } });
    if (!order || order.courierConsignmentId || ["DELIVERED", "CANCELLED", "RETURNED"].includes(order.status)) {
      await db.setting.deleteMany({ where: { key } });
      return { ok: false, configured: true, error: !order ? "Order not found" : order.courierConsignmentId ? "Already sent to courier" : "Closed orders cannot be sent to courier" };
    }
    calledCourier = true;
    const result = await createConsignment(order, account);
    if (!result.ok || !result.data?.consignment_id) {
      if (result.safeToRetry) await db.setting.deleteMany({ where: { key } });
      return { ...result, ok: false, error: result.safeToRetry ? result.error : `${result.error || "Courier response missing consignment ID"}. Booking outcome uncertain; check Steadfast ${courierAccountLabel(account)} by invoice before retrying and contact an administrator to reconcile.` };
    }
    // Never overwrite a concurrent status change to a closed state.
    await db.order.update({ where: { id }, data: { courierName: `Steadfast (${courierAccountLabel(account)})`, courierConsignmentId: String(result.data.consignment_id), courierStatus: result.data.delivery_status || "in_review", courierTracking: JSON.stringify(result.data) } });
    await db.order.updateMany({ where: { id, status: "ON_HOLD" }, data: { status: "SHIPPED" } });
    return { ...result, order, account };
  } catch (e) {
    // Before the network call there cannot be a remote booking. Afterwards preserve the claim.
    if (!calledCourier) await db.setting.deleteMany({ where: { key } }).catch(() => {});
    throw e;
  }
}
