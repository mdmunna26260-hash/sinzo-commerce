import crypto from "crypto";

export const SPIN_PRIZES = [3, 5, 8, 10, 15, 0] as const;
/** Exact integer distribution over 100 equally likely draws. */
export function prizeForDraw(draw: number): number {
  if (!Number.isInteger(draw) || draw < 0 || draw >= 100) throw new Error("Invalid draw");
  if (draw < 1) return 3;
  if (draw < 2) return 5;
  if (draw < 4) return 8;
  if (draw < 34) return 10;
  if (draw < 99) return 15;
  return 0;
}
export const SPIN_CAP = 300;
export const SPIN_DURATION_MS = 24 * 60 * 60 * 1000;

/** A random browser-held capability gives retries the same coupon without a new table.
 * It is NOT a verified customer identity; clearing site data permits another spin. */
export function spinCode(browserId: string): string | null {
  if (!/^[a-f0-9]{64}$/.test(browserId)) return null;
  return "SPIN-" + crypto.createHash("sha256").update("sinzo-spin-v1:" + browserId).digest("hex").slice(0, 24).toUpperCase();
}

export async function issueSpinCoupon(coupons: any, browserId: string, now = new Date()) {
  const code = spinCode(browserId);
  if (!code) throw new Error("Invalid spin session");
  const existing = await coupons.findUnique({ where: { code } });
  if (existing) return existing;
  const value = prizeForDraw(crypto.randomInt(100));
  try {
    return await coupons.create({ data: {
      code, type: "percent", value, maxDiscount: SPIN_CAP,
      // A no-discount outcome is a durable, inactive marker, never a usable coupon.
      usageLimit: value === 0 ? 0 : 1, usedCount: 0, active: value !== 0,
      startsAt: now, endsAt: new Date(now.getTime() + SPIN_DURATION_MS),
    } });
  } catch (error: any) {
    // Parallel requests for one browser converge on the same immutable prize.
    if (error?.code !== "P2002") throw error;
    const winner = await coupons.findUnique({ where: { code } });
    if (!winner) throw error;
    return winner;
  }
}
