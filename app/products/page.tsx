import { db } from "@/lib/db";
import { getSettings, publicSettings } from "@/lib/settings";
import { getCategories } from "@/lib/catalog";
import { navCats, shopCategoryCounts, shopCategoryIds } from "@/lib/category-tree";
import { productSearchWhere, resolveCategorySlug, clean } from "@/lib/search";
import { Header, Footer, Announcement } from "@/components/chrome";
import { ProductCard } from "@/components/parts";
import { ProductGridSkeleton, Skeleton } from "@/components/loading-ui";
import { Suspense } from "react";
import ShopLayout from "./shop-layout";
import InfiniteGrid from "./infinite-grid";
import Link from "next/link";
import { seoKeywords } from "@/lib/seo";

export const dynamic = "force-dynamic";

/* unstable_cache wrappers (60s TTL, same as the homepage ISR): the shop page is dynamic because
   it reads searchParams, so we cache the DB round-trips keyed by the full filter signature instead. */
import { unstable_cache } from "next/cache";
const cachedCount = (key: string, where: any) =>
  unstable_cache(() => db.product.count({ where }), ["shop-count", key], { revalidate: 60, tags: ["products"] })();
const cachedProducts = (key: string, where: any, orderBy: any) =>
  unstable_cache(() => db.product.findMany({
    where, orderBy,
    select: {
      id: true, title: true, slug: true, price: true, comparePrice: true, stock: true,
      badge: true, isNew: true, isBestSeller: true, saleEnds: true, preorder: true, outsideDeliveryFee: true,
      category: { select: { name: true } },
      images: { select: { url: true }, orderBy: { position: "asc" }, take: 6 },
      variants: { select: { id: true, size: true, color: true, stock: true, price: true }, orderBy: { id: "asc" } },
    },
  }), ["shop-products", key], { revalidate: 60, tags: ["products"] })();

type SP = { q?: string; category?: string; min?: string; max?: string; size?: string; color?: string; avail?: string; sort?: string; onsale?: string };

export const metadata = {
  title: "Shop All",
  description: "Shop pants, baggy trousers, wide leg pants, jackets, coats, shirts, dresses and more at SINZO — cash on delivery all over Bangladesh.",
  keywords: seoKeywords(["shop all", "all products", "pant", "baggy", "jacket"]),
};

export default async function ProductsPage(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  // ensure newer columns exist before the listing queries run
  const { ensureExtraTables } = await import("@/lib/db-ensure");
  await ensureExtraTables().catch(() => {});
  const s = await getSettings();
  const cfg = publicSettings(s);
  const cats = await getCategories();
  const sp = searchParams;

  const catSlugs = cats.map((c) => c.slug);
  // legacy/typo'd slugs (e.g. ?category=leather-jacket when the Category row is "lather-jacket")
  // still resolve — but an UNKNOWN slug must never silently show the whole catalogue
  const resolvedCat = resolveCategorySlug(sp.category, catSlugs);
  const catUnknown = !!sp.category && !resolvedCat;
  const activeCat = resolvedCat ? cats.find((c) => c.slug === resolvedCat) : undefined;
  const qpill = (slug?: string) => {
    const params = new URLSearchParams();
    for (const key of ["q", "min", "max", "size", "color", "avail", "sort", "onsale"] as const) {
      if (sp[key]) params.set(key, sp[key]!);
    }
    if (slug) params.set("category", slug);
    return "/products" + (params.toString() ? "?" + params.toString() : "");
  };
  const catCounts = await db.product.groupBy({ by: ["categoryId"], where: { status: "ACTIVE" }, _count: { _all: true } });
  const directCounts = new Map(catCounts.map((c) => [c.categoryId, c._count._all]));
  const countMap = shopCategoryCounts(cats, directCounts);
  const activeTotal = catCounts.reduce((a, c) => a + c._count._all, 0);
  // real variant sizes across active products (natural sort: 28…40, then S…XL)
  const vsRows = await db.productVariant.findMany({
    where: { stock: { gt: 0 }, product: { status: "ACTIVE" } },
    select: { size: true }, distinct: ["size"],
  });
  const allSizes = vsRows.map((v) => v.size).filter((s): s is string => !!s)
    .sort((a, b) => (/^\d+$/.test(a) && /^\d+$/.test(b) ? Number(a) - Number(b) : a.localeCompare(b)));

  return (
    <>
      <Announcement text={s.homepage?.announcement} />
      <Header storeName={cfg.store?.name || "Store"} categories={navCats(cats)} />
      <div className="container shop-wrap">
        {/* default "All Products" view: no title (was just blank space above the pills) —
            title only shows for a category, search results, or an unknown category */}
        {activeCat || catUnknown || sp.q ? (
          <>
            <div className="eyebrow">{activeCat ? "Category" : sp.q ? "Search" : "Shop"}</div>
            <h1 className="shop-title">
              {activeCat ? clean(activeCat.name) : catUnknown ? "No such category" : `Results for “${clean(sp.q)}”`}
            </h1>
          </>
        ) : null}

        {/* quick category pills — always visible, never re-loads */}
        <div className="shop-category-rail">
        <nav className="cat-pills" aria-label="Product categories">
          <Link className={"cat-pill" + (!sp.category ? " active" : "")} href={qpill(undefined)} aria-current={!sp.category ? "page" : undefined}>
            <span>All</span>{activeTotal > 0 && <span className="cat-pill-count">{activeTotal}</span>}
          </Link>
          {cats.map((c) => (
            <Link key={c.slug} className={"cat-pill" + (resolvedCat === c.slug ? " active" : "")} href={qpill(c.slug)} aria-current={resolvedCat === c.slug ? "page" : undefined}>
              <span>{clean(c.name)}</span><span className="cat-pill-count">{countMap.get(c.id) || 0}</span>
            </Link>
          ))}
        </nav>
        </div>

        {/* Only the RESULTS area enters a loading state when filters/search/sort
            change — header, pills, filter controls all stay mounted (no flash). */}
        <Suspense key={JSON.stringify(sp)} fallback={<ResultsFallback />}>
          <Results sp={{ ...sp, category: resolvedCat || undefined }} unknownCategory={catUnknown} cats={cats} sizes={allSizes} />
        </Suspense>
      </div>
      <Footer cfg={{ ...cfg, _nav: { categories: navCats(cats) } }} />
    </>
  );
}

/* Results skeleton: toolbar line + grid — same space the real results take */
function ResultsFallback() {
  return (
    <div aria-busy="true">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", margin: "6px 0 20px", gap: 12 }}>
        <Skeleton className="sk-line" style={{ width: 90, margin: 0 }} />
        <Skeleton className="sk-line" style={{ width: 96, height: 38, margin: 0, borderRadius: 4 }} />
      </div>
      <ProductGridSkeleton count={8} />
    </div>
  );
}

/* The data-dependent part: products query + toolbar/filters + grid */
async function Results({ sp, cats, sizes, unknownCategory }: { sp: SP; cats: { id: number; name: string; slug: string; parentId?: number | null }[]; sizes: string[]; unknownCategory?: boolean }) {
  const where: any = { status: "ACTIVE" };
  if (unknownCategory) where.id = -1; // show the empty state instead of an unfiltered catalogue
  if (sp.q) {
    const sw = productSearchWhere(sp.q); // case-insensitive on Postgres + every word must match
    if (sw) where.AND = [sw];
  }
  if (sp.category) {
    const c = cats.find((x) => x.slug === sp.category);
    if (c) {
      // Share the exact scope with the count on each category pill.
      where.categoryId = { in: shopCategoryIds(cats, c.id) };
    }
  }
  if (sp.min || sp.max) {
    where.price = {};
    if (sp.min) where.price.gte = parseFloat(sp.min);
    if (sp.max) where.price.lte = parseFloat(sp.max);
  }
  if (sp.onsale === "1") where.comparePrice = { not: null, gt: 0 };
  if (sp.avail === "1") where.stock = { gt: 0 };

  const orderBy: any =
    sp.sort === "price_asc" ? { price: "asc" } :
    sp.sort === "price_desc" ? { price: "desc" } :
    sp.sort === "popular" ? { views: "desc" } :
    sp.sort === "new" ? { createdAt: "desc" } :
    sp.sort === "oldest" ? { createdAt: "asc" } :
    [{ position: "asc" }, { id: "desc" }]; // default = admin drag&drop order

  // 60s server cache keyed by the exact filter set: /products uses searchParams (dynamic page),
  // so full-page ISR is not possible — this caches the expensive DB work instead, same TTL as home.
  const cacheKey = JSON.stringify({ where, orderBy });
  const totalMatching = await cachedCount(cacheKey, where);
  // select only card fields — descriptions/tags/sku stay on the server,
  // keeping the transferred page payload small on mobile connections
  let products = await cachedProducts(cacheKey, where, orderBy);

  if (sp.size) {
    products = products.filter((p) => p.variants.some((v) => v.size === sp.size && v.stock > 0));
  }
  if (sp.color) {
    products = products.filter((p) => p.variants.some((v) => (v.color || "").toLowerCase() === sp.color!.toLowerCase() && v.stock > 0));
  }

  const activeChips: { label: string; patch: Record<string, string | undefined> }[] = [];
  const chipCat = cats.find((c) => c.slug === sp.category);
  if (chipCat) activeChips.push({ label: clean(chipCat.name), patch: { category: undefined } });
  if (sp.size) activeChips.push({ label: "Size " + sp.size, patch: { size: undefined } });
  if (sp.min) activeChips.push({ label: "৳" + sp.min + "+", patch: { min: undefined } });
  if (sp.max) activeChips.push({ label: "≤ ৳" + sp.max, patch: { max: undefined } });
  if (sp.avail === "1") activeChips.push({ label: "In stock", patch: { avail: undefined } });
  if (sp.color) activeChips.push({ label: sp.color, patch: { color: undefined } });
  if (sp.onsale === "1") activeChips.push({ label: "On sale", patch: { onsale: undefined } });
  const chipQs = (patch: Record<string, string | undefined>) => {
    const params = new URLSearchParams();
    const merged = { ...sp, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) params.set(k, String(v));
    return "/products" + (params.toString() ? "?" + params.toString() : "");
  };

  return (
    <ShopLayout count={sp.size || sp.color ? products.length : totalMatching} cats={navCats(cats)} sizes={sizes}>
      {activeChips.length > 0 && (
        <div className="chips">
          {activeChips.map((c) => (
            <Link key={c.label} className="chip removable" href={chipQs(c.patch)} scroll={false}>
              {c.label} <span aria-hidden>×</span>
            </Link>
          ))}
        </div>
      )}
      {products.length === 0 ? (
        <div className="empty">
          <h3>Nothing here yet</h3>
          <p>{unknownCategory
            ? "We don't have a category by that name. Browse the full catalogue below."
            : "Try different filters or browse all products."}</p>
          <br /><Link className="btn btn-outline" href="/products">Clear filters</Link>
        </div>
      ) : (
        <InfiniteGrid products={products.map((p) => ({
          id: p.id, title: clean(p.title), slug: p.slug, price: p.price, comparePrice: p.comparePrice,
          image: p.images?.[0]?.url, images: (p.images || []).map((im) => im.url), categoryName: p.category?.name, stock: Math.max(p.stock, p.variants.reduce((s, v) => s + v.stock, 0)),
          isNew: p.isNew, isBestSeller: p.isBestSeller, badge: p.badge, preorder: !!p.preorder,
          saleEnds: (p as any).saleEnds ? new Date((p as any).saleEnds).toISOString() : null,
          outsideDeliveryFee: (p as any).outsideDeliveryFee ?? null,
          colors: Array.from(new Set(p.variants.filter((v) => (p.preorder || v.stock > 0) && v.color).map((v) => v.color!))),
          sizes: [...new Set(p.variants.filter((v) => (p.preorder || v.stock > 0) && v.size).map((v) => v.size!))].sort(),
          /* default variant for one-tap quick add: only usable when there is nothing to choose
             (<=1 size, <=1 colour), which is exactly when QuickAdd skips the popover */
          qa: (() => {
            const pick = p.variants.find((v) => v.stock > 0) || p.variants[0];
            if (!pick) return null;
            const sizes = new Set(p.variants.map((v) => v.size).filter(Boolean));
            const cols = new Set(p.variants.map((v) => v.color).filter(Boolean));
            if (sizes.size > 1 || cols.size > 1) return null;
            return { variantId: pick.id, price: pick.price || p.price, stock: pick.stock, size: pick.size, color: pick.color };
          })(),
        }))} />
      )}
    </ShopLayout>
  );
}
