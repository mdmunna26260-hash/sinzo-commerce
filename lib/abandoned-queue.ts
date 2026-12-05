import { RECOVERY_DELAY } from "./recovery-security";

/* Inactivity is a practical signal, not proof that a customer has left forever.
   Use this exact predicate for both the queue and the navigation counter. */
export function abandonedQueueWhere(now = Date.now()) {
  return {
    checkoutStatus: "OPEN",
    recovered: false,
    convertedOrderId: null,
    updatedAt: { lte: new Date(now - RECOVERY_DELAY) },
  };
}

export const ABANDONED_PAGE_SIZE = 50;
export function abandonedPage(value: unknown): number {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string" || !/^[1-9]\d{0,5}$/.test(raw)) return 1;
  return Number(raw);
}
