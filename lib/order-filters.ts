/* Order-list filters — one place that turns `?product=…&size=…` into a Prisma `where`.
 *
 * Why this module exists: the list page could only filter by TAB (status) in the query; the
 * payment / date / zone selects and the search box were applied in the browser, to the 50 rows
 * already on screen. The page said so out loud ("payment, date and zone filters apply to this
 * page only"), which is the opposite of what a filter is for: with 306 orders, "Paid + last 7
 * days" or "everything containing this product in size M" has to reach the whole table, and the
 * tab badges have to agree with it.
 *
 * Everything here is pure (a `where` object + arithmetic on dates) so it is tested without a
 * database: tests/order-filters.test.cjs.
 */
import { ci } from "./search";
import { dhakaDayStart, dhakaMidnight, shiftDateKey } from "./dhaka-time";

export const ORDER_RANGES = ["today", "yesterday", "week", "month", "custom"] as const;
export type OrderRange = (typeof ORDER_RANGES)[number] | "";

export type OrderFilters = {
  q: string;
  product: number | null;
  size: string;
  payment: "" | "PAID" | "PENDING";
  zone: "" | "INSIDE_DHAKA" | "OUTSIDE_DHAKA";
  range: OrderRange;
  /** custom range, store-calendar (Asia/Dhaka) dates, YYYY-MM-DD */
  from: string;
  to: string;
};

export const EMPTY_ORDER_FILTERS: OrderFilters = {
  q: "", product: null, size: "", payment: "", zone: "", range: "", from: "", to: "",
};

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
/* Sizes are short labels: S, M, L, XL, 2XL, 30, 32, "Free Size". Anything longer is garbage
   from the URL and is dropped rather than turned into a LIKE pattern. */
const SIZE_KEY = /^[A-Za-z0-9][A-Za-z0-9 .+\-/]{0,15}$/;

const str = (value: unknown) => (typeof value === "string" ? value : Array.isArray(value) && typeof value[0] === "string" ? value[0] : "");

/** Normalise whatever is in the URL. Unknown/oversized values become "no filter", never a 500. */
export function parseOrderFilters(params: any): OrderFilters {
  const rawQ = str(params?.q).trim().slice(0, 60);
  const rawProduct = Number(str(params?.product));
  /* The id column is `Int` = int4 (max 2 147 483 647). This filter is new, so nothing in the
     wild ever sent a bigger number — but the moment `?product=` exists, a hand-edited or
     truncated URL can: Postgres rejects the bind ("value out of range for type integer", Prisma
     P2033) and the page becomes a 500 instead of a list. Cheap guard, so it is here from day
     one: anything past int4 max is simply "no filter". */
  const product = Number.isSafeInteger(rawProduct) && rawProduct > 0 && rawProduct <= 2147483647 ? rawProduct : null;
  const rawSize = str(params?.size).trim();
  const size = SIZE_KEY.test(rawSize) ? rawSize : "";
  const payment = str(params?.payment).toUpperCase();
  const zone = str(params?.zone).toUpperCase();
  const rawRange = str(params?.range).toLowerCase();
  const range = (ORDER_RANGES as readonly string[]).includes(rawRange) ? (rawRange as OrderRange) : "";
  let from = str(params?.from).trim();
  let to = str(params?.to).trim();
  from = DATE_KEY.test(from) && dhakaMidnight(from) ? from : "";
  to = DATE_KEY.test(to) && dhakaMidnight(to) ? to : "";
  // typed backwards (from after to) is a typo, not an empty result set
  if (from && to && from > to) [from, to] = [to, from];
  return {
    q: rawQ,
    product,
    size,
    payment: payment === "PAID" || payment === "PENDING" ? (payment as "PAID" | "PENDING") : "",
    zone: zone === "INSIDE_DHAKA" || zone === "OUTSIDE_DHAKA" ? (zone as OrderFilters["zone"]) : "",
    range,
    // a custom range without any date is the same as no range at all
    from: range === "custom" ? from : "",
    to: range === "custom" ? to : "",
  };
}

/** Which filters are actually narrowing the list (for the badge, the chips and "Clear"). */
export function activeOrderFilters(filters: OrderFilters): (keyof OrderFilters)[] {
  const active: (keyof OrderFilters)[] = [];
  if (filters.q) active.push("q");
  if (filters.product) active.push("product");
  if (filters.size) active.push("size");
  if (filters.payment) active.push("payment");
  if (filters.zone) active.push("zone");
  if (filters.range) active.push("range");
  return active;
}

export function orderFilterCount(filters: OrderFilters): number {
  return activeOrderFilters(filters).length;
}

/** `from`/`to` chips describe themselves; a preset is one chip, custom is one chip too. */
export function filtersToSearch(filters: OrderFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.product) params.set("product", String(filters.product));
  if (filters.size) params.set("size", filters.size);
  if (filters.payment) params.set("payment", filters.payment);
  if (filters.zone) params.set("zone", filters.zone);
  if (filters.range) params.set("range", filters.range);
  if (filters.range === "custom") {
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
  }
  return params;
}

/**
 * The createdAt window. Presets are rolling windows that END with today (inclusive) and start
 * at Dhaka midnight, so "last 7 days" means today + the 6 before it — not "168 hours ago",
 * which would drop this morning's orders on a slow afternoon.
 */
export function orderFilterRange(filters: OrderFilters, now: Date = new Date()): { gte?: Date; lt?: Date } | null {
  const same = (key: string) => (DATE_KEY.test(key) ? dhakaMidnight(key) : null);
  switch (filters.range) {
    case "today": return { gte: dhakaDayStart(now), lt: dhakaDayStart(now, 1) };
    case "yesterday": return { gte: dhakaDayStart(now, -1), lt: dhakaDayStart(now) };
    case "week": return { gte: dhakaDayStart(now, -6), lt: dhakaDayStart(now, 1) };
    case "month": return { gte: dhakaDayStart(now, -29), lt: dhakaDayStart(now, 1) };
    case "custom": {
      const gte = filters.from ? same(filters.from) : null;
      const to = filters.to ? same(filters.to) : null;
      const lt = to ? same(shiftDateKey(filters.to, 1)) : null;
      if (!gte && !lt) return null;
      return { ...(gte ? { gte } : {}), ...(lt ? { lt } : {}) };
    }
    default: return null;
  }
}

/**
 * Prisma `where` for the secondary filters. Composable: the caller nests it next to the tab
 * and queue fragments (`{ AND: [tabWhere, filterWhere] }`) instead of spreading, because two
 * fragments can legitimately both be `OR`.
 *
 * Size is matched on the stored label, not on variantId: OrderItem keeps `variantId` but has
 * no relation to ProductVariant (by design — the label is the historical record), and the label
 * is always built as `size · color` (lib/checkout-items.ts). So a 2024 order whose variant row
 * has since been deleted still filters correctly, which is exactly what an admin wants when
 * they look for "all the XLs we sold".
 */
export function orderFilterWhere(filters: OrderFilters, now: Date = new Date()): Record<string, unknown> {
  const and: Record<string, unknown>[] = [];

  if (filters.q) {
    /* Every term must match somewhere (so "sadia 017" narrows instead of widening), and each
       term is checked against the order and its lines. ci() keeps this case-insensitive on
       Postgres without breaking SQLite in dev (lib/search.ts). */
    for (const term of filters.q.split(/\s+/).filter(Boolean).slice(0, 4)) {
      and.push({
        OR: [
          { code: ci(term) },
          { name: ci(term) },
          { phone: ci(term) },
          { courierConsignmentId: ci(term) },
          { items: { some: { OR: [{ title: ci(term) }, { variant: ci(term) }] } } },
        ],
      });
    }
  }

  if (filters.product) and.push({ items: { some: { productId: filters.product } } });

  if (filters.size) {
    and.push({
      items: {
        some: {
          OR: [
            { variant: filters.size },                    // no colour on this variant
            { variant: { startsWith: filters.size + " · " } }, // "M · White"
            { variant: { startsWith: filters.size + " / " } }, // older rows built with " / "
          ],
        },
      },
    });
  }

  if (filters.payment) and.push({ paymentStatus: filters.payment });
  if (filters.zone) and.push({ area: filters.zone });

  const range = orderFilterRange(filters, now);
  if (range) and.push({ createdAt: range });

  return and.length ? { AND: and } : {};
}

/** Canonical size order for the picker: letters first, then numbers, then the odd ones. */
export function sortSizes(sizes: (string | null | undefined)[]): string[] {
  const rank = (size: string) => {
    const letters = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "2XL", "3XL", "4XL", "5XL"];
    const upper = size.toUpperCase().replace(/\s+/g, " ");
    const index = letters.indexOf(upper);
    if (index >= 0) return [0, index] as const;
    if (/^\d+(\.\d+)?$/.test(upper)) return [1, Number(upper)] as const;
    return [2, 0] as const;
  };
  return [...new Set(sizes.map((s) => String(s || "").trim()).filter(Boolean))]
    .sort((a, b) => {
      const [ga, va] = rank(a);
      const [gb, vb] = rank(b);
      if (ga !== gb) return ga - gb;
      if (va !== vb) return va - vb;
      return a.localeCompare(b);
    });
}
