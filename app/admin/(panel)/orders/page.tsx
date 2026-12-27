import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { workflowQueue, orderTabWhere, tabCounts, readyToSendWhere } from "@/lib/admin-workflow";
import { orderFilterWhere, parseOrderFilters, sortSizes } from "@/lib/order-filters";
import OrdersClient from "./client";

export const dynamic = "force-dynamic";
export const metadata = { title: "Orders" };

/* The list used to be a hard `take: 200` with the tab/date/zone/search filters applied in
   the browser. Anything older than the newest 200 orders was invisible — unreachable from
   every tab, and the tab badges only ever described those 200 rows. It is now a real page:
   the tab is part of the query, the pager walks the whole table, and the badges count what
   the pager can reach. */
const PAGE_SIZE = 50;
const MAX_PAGE = 100_000;

export default async function OrdersPage(props: { searchParams: Promise<any> }) {
  const searchParams = await props.searchParams;
  await requireAdmin(searchParams, "orders");
  const tab = typeof searchParams?.tab === "string" && /^[A-Z_]+$/.test(searchParams.tab) ? searchParams.tab : "ALL";
  const queue = workflowQueue(tab, searchParams.queue);
  const requestedPage = Number(searchParams?.page);
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? Math.min(requestedPage, MAX_PAGE) : 1;

  /* Secondary filters (?product, ?size, ?payment, ?zone, ?range/?from/?to, ?q) now run in the
     query, next to the tab — see lib/order-filters.ts. They used to be browser-side on the 50
     visible rows, so "Paid + last 7 days" could answer with an empty page while matching
     orders sat on page 3. Nested in AND (not spread) because two fragments may both use OR. */
  const filters = parseOrderFilters(searchParams);
  const filterWhere = orderFilterWhere(filters);
  /* `ReturnType<typeof orderTabWhere>` is Prisma.OrderWhereInput without importing Prisma —
     one less place to touch if the schema provider changes. Cast at the boundary only. */
  type OrderWhere = ReturnType<typeof orderTabWhere>;
  const combine = (...parts: any[]): OrderWhere => {
    const kept = parts.filter((part) => part && Object.keys(part).length);
    return (kept.length ? { AND: kept } : {}) as OrderWhere;
  };
  const scoped = combine(queue?.where, filterWhere); // everything except the tab
  const where = combine(queue?.where, orderTabWhere(tab), filterWhere);

  const [orders, total, statusRows, readyCount, preorderCount, products, sizeRows] = await Promise.all([
    db.order.findMany({
      where,
      include: { items: { include: { product: { select: { images: { orderBy: { position: "asc" }, take: 1, select: { url: true } } } } } } },
      orderBy: { id: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    db.order.count({ where }),
    // per-status counts UNDER the filters: every tab badge answers "if I switched to this tab,
    // how many orders would I see" — the old badges ignored payment/date/zone entirely
    db.order.groupBy({ by: ["status"], where: scoped, _count: { _all: true } }),
    db.order.count({ where: combine(scoped, readyToSendWhere()) }),
    db.order.count({ where: combine(scoped, { items: { some: { preorder: true } } }) }),
    // only products that actually appear in an order — a picker full of drafts and archived
    // items would be noise; the picker is sorted by title so it can be scanned
    db.product.findMany({ where: { orderItems: { some: {} } }, select: { id: true, title: true }, orderBy: { title: "asc" } }),
    // sizes come from the catalogue, not from the 50 rows on screen, so "XL" also reaches
    // order lines whose variant row was deleted or renamed after the sale
    db.productVariant.findMany({ where: { size: { not: null } }, distinct: ["size"], select: { size: true } }),
  ]);

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const statusCounts: Record<string, number> = {};
  let matching = 0;
  for (const row of statusRows) {
    statusCounts[row.status] = row._count._all;
    matching += row._count._all; // "All" under the current filters, whatever tab is open
  }
  const counts = tabCounts(statusCounts, readyCount, preorderCount, matching);

  const data = orders.map((o) => ({
    id: o.id, code: o.code, name: o.name, phone: o.phone, address: o.address, area: o.area, total: o.total,
    adminNote: o.adminNote, status: o.status, paymentStatus: o.paymentStatus, paymentMethod: o.paymentMethod,
    riskLevel: o.riskLevel, source: o.source, courierName: o.courierName,
    courierConsignmentId: o.courierConsignmentId, courierStatus: o.courierStatus,
    createdAt: o.createdAt.toISOString(), items: o.items.map((i) => ({ title: i.title, qty: i.qty, variant: i.variant, image: i.image || i.product?.images[0]?.url || null, preorder: !!i.preorder })),
  }));

  return (
    <OrdersClient
      /* No `page` in the key on purpose: paging must not remount the client, or the
         admin's search/payment/date filters would silently clear between pages. */
      key={tab + ":" + (queue?.name || "all")}
      initial={data}
      initialTab={tab}
      initialQueue={queue?.name || ""}
      page={page}
      pages={pages}
      total={total}
      counts={counts}
      pageSize={PAGE_SIZE}
      filters={filters}
      products={products}
      sizes={sortSizes(sizeRows.map((row) => row.size))}
    />
  );
}
