import { db } from "./db";

/** Old orders used the checkout eid, new orders use the order code. If the
 * lookup fails, skip the browser Purchase rather than invent a mismatched ID.
 * No delivery row means genuinely legacy only when the lookup succeeded. */
export async function metaPurchaseEventId(orderId: number, code: string, legacyId: string): Promise<string | null> {
  try {
    const delivery = await db.metaPurchaseDelivery.findUnique({ where: { orderId }, select: { orderId: true } });
    return delivery ? code : legacyId;
  } catch {
    console.warn("[meta-purchase] Cannot resolve browser event identity; skipping browser Purchase");
    return null;
  }
}
