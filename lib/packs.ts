/* Multi-pack ("3-pack") builder — the shop already PRICES quantity combos (lib/combo.ts:
   `[{qty:3,total:2300}]` = "3 ta 2300"), but the product page only rendered them as read-only
   chips, so buying a 3-pack meant tapping "+" three times and hoping the shopper thought to
   change the colour each time. This module turns a combo tier into a pack the customer can
   actually fill: N slots, each a variant, added to the cart in one tap.

   Pricing is NOT computed here: the tier total already comes from `comboOffers` and is enforced
   server-side at checkout (lib/checkout-items.ts → comboQuote). Everything below is selection +
   validation, so it can be tested without a browser or a database.
*/
import { normalizeComboOffers } from "./combo";

export type PackOption = {
  qty: number;
  /** what the customer pays for the whole pack */
  total: number;
  /** per-item average, for the "৳767 each" line — rounded, display only */
  unit: number;
  /** compared with buying `qty` at the base price; 0 for the 1-pack */
  save: number;
  label: string;
};

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

function money(n: number): string {
  return Math.round(n).toLocaleString("en-IN");
}

/**
 * The pack switch: always a 1-pack, plus every combo tier that is actually cheaper than buying
 * the same quantity one by one. A tier that costs MORE (misconfigured in admin) is dropped here
 * for the same reason comboQuote() never applies it — a "deal" must never raise the price.
 */
export function packOptions(basePrice: number, offers: unknown): PackOption[] {
  const base = Number(basePrice);
  const out: PackOption[] = [];
  if (Number.isFinite(base) && base > 0) {
    out.push({ qty: 1, total: round2(base), unit: round2(base), save: 0, label: "1-pack" });
  }
  for (const tier of normalizeComboOffers(offers)) {
    const save = round2(tier.qty * base - tier.total);
    if (!(save > 0)) continue;
    const unit = round2(tier.total / tier.qty);
    out.push({ qty: tier.qty, total: round2(tier.total), unit, save, label: `${tier.qty}-pack` });
  }
  return out;
}

export type VariantLike = { id: number; size?: string | null; color?: string | null; stock?: number | null; price?: number | null };

/** "Black · M", "Black", "M", or a stable fallback — the label the shopper reads in a slot. */
export function variantLabel(variant: VariantLike): string {
  const parts = [variant.color, variant.size].map((part) => String(part || "").trim()).filter(Boolean);
  return parts.length ? parts.join(" · ") : `Variant #${variant.id}`;
}

/** A slot can only be filled by a variant that can actually ship (unless the product is preorder). */
export function isVariantAvailable(variant: VariantLike, preorder: boolean): boolean {
  return preorder || Number(variant.stock ?? 0) > 0;
}

/**
 * Pre-fill the slots when the shopper switches to a pack: the variant they were already
 * looking at goes in slot 1, and the rest take the next in-stock variants in catalogue order —
 * preferring a DIFFERENT colour where one exists, because "pick any 3 colours" is the point.
 * Nothing here is a hard rule: every slot stays editable, and duplicates are allowed (a
 * customer who wants three blacks is not an error).
 */
export function defaultPackSlots(
  qty: number,
  variants: VariantLike[],
  activeVariantId: number | null,
  preorder: boolean,
): (number | null)[] {
  const count = Math.max(1, Math.floor(qty));
  if (!variants.length) return Array.from({ length: count }, () => null);
  const active = variants.find((variant) => variant.id === activeVariantId) || null;
  const available = variants.filter((variant) => isVariantAvailable(variant, preorder));
  const pick: VariantLike[] = [];
  if (active) pick.push(active);
  const colors = new Set(pick.map((variant) => String(variant.color || "")));
  // second pass: a colour we have not used yet, then anything still available, then anything
  for (const pool of [
    available.filter((variant) => !colors.has(String(variant.color || ""))),
    available.filter((variant) => colors.has(String(variant.color || ""))),
    variants,
  ]) {
    for (const variant of pool) {
      if (pick.length >= count) break;
      if (pick.some((chosen) => chosen.id === variant.id) && variants.length >= count) continue;
      pick.push(variant);
    }
    if (pick.length >= count) break;
  }
  return Array.from({ length: count }, (_, index) => pick[index]?.id ?? null);
}

export type PackPlan = {
  ok: boolean;
  /** why the pack cannot be added, in the shopper's language */
  reason: string | null;
  /** one cart line per slot — the cart merges them by product:variant itself */
  lines: { variantId: number | null; qty: number }[];
  total: number;
  unit: number;
};

/**
 * Validate the filled pack and turn it into cart lines. `total` is the tier total — the same
 * number the server will charge, because checkout re-prices from `comboOffers`; this is what the
 * button says, not what the order trusts.
 */
export function packPlan(
  slotIds: (number | null)[],
  option: PackOption,
  variants: VariantLike[],
  opts: { preorder?: boolean; productStock?: number | null } = {},
): PackPlan {
  const preorder = !!opts.preorder;
  const empty: PackPlan = { ok: false, reason: null, lines: [], total: option.total, unit: option.unit };
  if (slotIds.length !== option.qty) {
    return { ...empty, reason: `Ei pack e ${option.qty} ta item lagbe` };
  }
  if (!variants.length) {
    // product without variants (one size) — one line per unit is still the honest shape
    return { ok: true, reason: null, lines: Array.from({ length: option.qty }, () => ({ variantId: null, qty: 1 })), total: option.total, unit: option.unit };
  }
  const lines: PackPlan["lines"] = [];
  for (const [index, id] of slotIds.entries()) {
    const variant = variants.find((candidate) => candidate.id === id);
    if (!variant) return { ...empty, reason: `Item ${index + 1}: ekta variant select korun` };
    if (!isVariantAvailable(variant, preorder)) {
      return { ...empty, reason: `${variantLabel(variant)} stock e nei — onno ekta select korun` };
    }
    lines.push({ variantId: variant.id, qty: 1 });
  }
  /* Stock is checked the way checkout checks it (lib/checkout-items.ts): the cart merges the
     slots into per-variant lines, and the whole product may not exceed the product's own stock.
     Without this a pack of three passes here and fails at the last step of checkout. */
  if (!preorder) {
    const counts = new Map<number, number>();
    for (const line of lines) if (line.variantId != null) counts.set(line.variantId, (counts.get(line.variantId) || 0) + 1);
    for (const [id, count] of counts) {
      const variant = variants.find((candidate) => candidate.id === id)!;
      if (count > Number(variant.stock ?? 0)) {
        return { ...empty, reason: `${variantLabel(variant)} matro ${Math.max(0, Number(variant.stock ?? 0))} ta ache` };
      }
    }
    const productStock = opts.productStock == null ? null : Number(opts.productStock);
    if (productStock != null && Number.isFinite(productStock) && lines.length > productStock) {
      return { ...empty, reason: `Ei product er stock matro ${Math.max(0, productStock)} ta` };
    }
  }
  return { ok: true, reason: null, lines, total: option.total, unit: option.unit };
}

/**
 * What the cart will actually charge for these slots. A tier is a flat "3 ta ৳3,000", but
 * checkout prices packs as `min(Σ variant prices, tier total)` (comboQuote never raises the
 * price, and it quotes against the cart's weighted average unit). So a shopper who fills the
 * pack with cheaper variants pays the cheaper number, and the PDP has to say the same thing
 * the cart will — never the tier total on its own.
 */
export function packPayTotal(
  slotIds: (number | null)[],
  option: PackOption,
  variants: VariantLike[],
  basePrice: number,
): { base: number; pay: number; save: number } {
  let base = 0;
  for (const id of slotIds) {
    const variant = variants.find((candidate) => candidate.id === id);
    const price = Number(variant?.price ?? basePrice);
    base += Number.isFinite(price) && price > 0 ? price : Number(basePrice) || 0;
  }
  base = round2(base);
  const pay = round2(Math.min(base, option.total));
  return { base, pay, save: round2(Math.max(0, base - pay)) };
}

/** "3 ta · ৳2,300 (৳767 each, save ৳400)" — one string, used by the summary and the button. */
export function packSummary(option: PackOption): string {
  if (option.qty === 1) return `৳${money(option.total)}`;
  const parts = [`৳${money(option.total)}`, `৳${money(option.unit)} each`];
  if (option.save > 0) parts.push(`save ৳${money(option.save)}`);
  return parts.join(" · ");
}
