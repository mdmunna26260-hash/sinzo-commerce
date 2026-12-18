import type { CartLine } from "@/components/store";

// A variant change can target a line already in the cart. Keep one identity,
// combine quantities, and respect the destination variant's current stock.
export function updateCartLine(lines: CartLine[], key: string, patch: Partial<CartLine>): CartLine[] {
  const original = lines.find((line) => line.key === key);
  if (!original) return lines;
  const updated = { ...original, ...patch };
  if (patch.variantId != null) updated.key = `${updated.productId}:${patch.variantId}`;
  const limit = updated.stock > 0 ? updated.stock : 99;
  const other = updated.key !== key ? lines.find((line) => line.key === updated.key && !!line.freeGift === !!updated.freeGift) : undefined;
  updated.qty = Math.max(1, Math.min((updated.qty || 1) + (other?.qty || 0), limit));
  return lines.filter((line) => line !== other).map((line) => line === original ? updated : line);
}
