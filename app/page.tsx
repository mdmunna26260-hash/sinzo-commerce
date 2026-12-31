import Link from "next/link";
import { Fragment } from "react";
import type { CSSProperties } from "react";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { getSettings, publicSettings } from "@/lib/settings";
import { getCategories } from "@/lib/catalog";
import { navCats } from "@/lib/category-tree";
import { Header, Footer, Announcement } from "@/components/chrome";
import { ProductCard } from "@/components/parts";
import { CartProvider } from "@/components/store";
import Carousel from "@/components/home/carousel";
import HeroCarousel from "@/components/home/hero-carousel";
import FeaturedDropsCarousel from "@/components/home/featured-drops";
import { pickFeaturedDrops } from "@/lib/featured-drops";
import SmartImg from "@/components/smart-img";
import SafeSection from "@/components/safe-section";
import RecentlyViewedServer from "@/components/recently-viewed-server";
import { makeReviewLoop } from "@/lib/review-marquee";
import { discountPercent, pickDiscountProducts, pickLimitedProducts, selectHomeShelves } from "@/lib/home-merchandising";
import { buildHomeHeroSlides } from "@/lib/home-hero";
import { imgSrc } from "@/components/img-src";
import { mergeHomeSections } from "@/lib/home-sections";

/* ISR: the page is cached and re-rendered in the background, so a visitor never waits for
   the database. 60s keeps stock badges and the featured collection current; cart and
   checkout re-check price and stock against the DB, so this cannot cause an oversell.
   force-dynamic used to make every single page view pay 3-4 Postgres round-trips. */
export const revalidate = 60;

const CAT_IMG: Record<string, string> = { shirts: "shirt", outerwear: "coat", dresses: "dress", bottoms: "trousers", knitwear: "knit", accessories: "bag", "t-shirts": "tee" };

/* editorial section header: 01 — Eyebrow / Title / View All */
function Head({ no, eyebrow, title, href }: { no: string; eyebrow: string; title: string; href?: string }) {
  return (
    <div className="section-head2">
      <div>
        <div className="sh-eyebrow"><span className="sh-no">{no}</span>{eyebrow}</div>
        <h2>{title}</h2>
      </div>
      {href && <Link className="sh-link" href={href}>View All <span aria-hidden>→</span></Link>}
    </div>
  );
}

function ProductShelf({ products }: { products: any[] }) {
  if (!products.length) return null;
  return (
    <div className="grid grid-4 shelf-grid">
      {products.map((product: any, index: number) => <ProductCard key={product.id} p={product} rd={index % 4} />)}
    </div>
  );
}

function CatTile({ c, rd }: { c: any; rd?: number }) {
  const seed = "/uploads/seed/p-" + (CAT_IMG[c.slug] || "shirt") + "-600.webp";
  const tileSrc = c.image
    ? (c.image.includes("/uploads/seed/") ? c.image.replace(/\.jpg$/, "-600.webp") : (c.image.match(/^\/api\/media\/([a-z0-9]+)$/i) ? c.image + "/w600" : c.image))
    : seed;
  return (
    <Link className="ctile reveal" href={"/products?category=" + c.slug} style={rd != null ? ({ "--rd": rd } as CSSProperties) : undefined}>
      {/* SmartImg owns the broken-image fallback. An inline onError={(e) => …} here used to sit on this
          <img>; this tile is passed into <Carousel> (a client component), and React refuses function props
          across that boundary — it threw while serializing the payload, so the server HTML looked fine
          (curl/SEO saw the page) and every browser replaced it with the OOPS card after hydration. */}
      <SmartImg src={tileSrc} alt={c.name} fallback={seed} sizes="(max-width: 899px) 45vw, 23vw" widths={[300, 600, 1000]} />
      <div className="ctile-label"><span>{c.description?.slice(0, 40) || "Collection"}</span><h3>{c.name}</h3></div>
    </Link>
  );
}

type HomeReview = { id: number; name: string; rating: number; text: string; product: { title: string } };
function Quote({ r, hidden }: { r: HomeReview; hidden?: boolean }) {
  const rating = Math.max(0, Math.min(5, Math.round(r.rating)));
  return (
    <div className="quote2" role="listitem" data-review-id={r.id} aria-hidden={hidden || undefined}>
      <span className="q-mark" aria-hidden="true">“</span>
      <span className="stars" role="img" aria-label={`${rating} out of 5 stars`}>{"★".repeat(rating)}{"☆".repeat(5 - rating)}</span>
      <p>{r.text}</p>
      <div className="who">{r.name || "Customer"} — {(r.product?.title || "SINZO").slice(0, 24)}…</div>
    </div>
  );
}

export default async function HomePage() {
  try {
    return await HomeContent();
  } catch (e: any) {
    console.error("HomePage render error:", e?.message);
    return <div className="container" style={{ padding: "80px 24px", textAlign: "center" }}><h1 className="brand-wm">SINZO</h1><p style={{ color: "var(--muted)" }}>Page load korte halka somossa hocche — refresh korun.</p></div>;
  }
}

async function HomeContent() {
  const { ensureExtraTables } = await import("@/lib/db-ensure");
  await ensureExtraTables().catch(() => {});
  const s = await getSettings();
  const cfg = publicSettings(s);
  const cats = await getCategories();
  const featuredSlug = s.homepage?.featuredCollection || "new-arrivals";
  const pantsSlug = typeof s.homepage?.pantsCollection === "string" ? s.homepage.pantsCollection.trim().slice(0, 120) : "";
  // Select only what homepage cards and the merchandising rules need — full
  // descriptions, tags and SKUs stay on the server and out of the page payload.
  const productCardSelect = {
    id: true, title: true, slug: true, price: true, comparePrice: true, stock: true, lowStock: true,
    badge: true, isNew: true, isBestSeller: true, position: true, status: true, preorder: true, saleEnds: true, outsideDeliveryFee: true,
    category: { select: { name: true } },
    images: { select: { url: true }, orderBy: { position: "asc" as const }, take: 6 },
    variants: { select: { size: true, color: true, stock: true } },
  } as const;
  const colProductSelect = { product: { select: productCardSelect } } as const;
  // Filter before the collection cap so archived or unavailable entries cannot
  // hide eligible products further down the collection.
  const collectionProducts = {
    where: { product: { is: { status: "ACTIVE", OR: [{ preorder: true }, { stock: { gt: 0 } }, { variants: { some: { stock: { gt: 0 } } } }] } } },
    orderBy: [{ product: { position: "asc" } }, { productId: "asc" }],
    take: 24,
    select: colProductSelect,
  } satisfies Prisma.Collection$productsArgs;
  const [featuredCol, pantsCol, bestSellers, reviews, activeCatalog] = await Promise.all([
    db.collection.findUnique({
      where: { slug: featuredSlug },
      include: { products: collectionProducts },
    }),
    pantsSlug ? db.collection.findUnique({
      where: { slug: pantsSlug },
      include: { products: collectionProducts },
    }) : Promise.resolve(null),
    db.collection.findUnique({
      where: { slug: "best-sellers" },
      include: { products: collectionProducts },
    }),
    // All published reviews, once each; featured first. Never expose pending
    // reviews or private phone fields, and never cap the animation at four.
    db.review.findMany({
      where: { status: "APPROVED" },
      select: { id: true, name: true, rating: true, text: true, product: { select: { title: true } } },
      orderBy: [{ featured: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    }),
    db.product.findMany({
      where: { status: "ACTIVE" },
      select: productCardSelect,
      orderBy: [{ position: "asc" }, { id: "desc" }],
      take: 80,
    }),
  ]);
  const reviewLoop = makeReviewLoop(reviews);
  const hp = s.homepage || {};
  const bust = (() => { let h = 0; const str = JSON.stringify(hp); for (let i = 0; i < str.length; i++) { h = ((h << 5) - h + str.charCodeAt(i)) | 0; } return Math.abs(h).toString(36); })();
  const vb = (u?: string) => (u ? (u.includes("?") ? u + "&v=" + bust : u + "?v=" + bust) : u);

  const toCards = (products: any[]) => products
    .filter((product: any) => product.status === "ACTIVE")
    .sort((a: any, b: any) => (a.position || 0) - (b.position || 0) || a.id - b.id)
    .map((product: any) => ({
      id: product.id, title: product.title, slug: product.slug, price: product.price,
      comparePrice: product.comparePrice, image: product.images?.[0]?.url,
      images: (product.images || []).map((image: any) => image.url),
      categoryName: product.category?.name,
      stock: Math.max(product.stock, (product.variants || []).reduce((sum: number, variant: any) => sum + variant.stock, 0)),
      lowStock: product.lowStock, position: product.position,
      isNew: product.isNew, isBestSeller: product.isBestSeller, badge: product.badge, preorder: !!product.preorder,
      saleEnds: product.saleEnds ? new Date(product.saleEnds).toISOString() : null,
      sizes: Array.from(new Set((product.variants || []).filter((variant: any) => (product.preorder || variant.stock > 0) && variant.size).map((variant: any) => variant.size))).sort(),
      colors: Array.from(new Set((product.variants || []).filter((variant: any) => (product.preorder || variant.stock > 0) && variant.color).map((variant: any) => variant.color))),
    }));
  const cp = (collection: any) => toCards((collection?.products || []).map((entry: any) => entry.product));
  const featuredProducts = cp(featuredCol);
  const catalogCards = toCards(activeCatalog);
  const discountCandidates = pickDiscountProducts(catalogCards, 80);
  const limitedProducts = pickLimitedProducts(catalogCards, 8).map((product) => ({ ...product, badge: product.badge || "limited" }));
  // Winter Limited department: products whose category is the winter main cat or one of its subcats
  const winterCatIds = cats.filter((c: any) => c.slug === "winter-limited" || c.parentId != null && cats.find((x: any) => x.id === c.parentId)?.slug === "winter-limited").map((c: any) => c.id);
  const winterProducts = winterCatIds.length ? await db.product.findMany({
    where: { status: "ACTIVE", categoryId: { in: winterCatIds } },
    orderBy: [{ position: "asc" }, { id: "asc" }], take: 8,
    select: { id: true, title: true, slug: true, price: true, comparePrice: true, stock: true, badge: true, isNew: true, isBestSeller: true, saleEnds: true, preorder: true, category: { select: { name: true } }, images: { select: { url: true }, orderBy: { position: "asc" }, take: 1 }, variants: { select: { id: true, size: true, color: true, stock: true, price: true } } },
  }) : [];
  const heroSlides = buildHomeHeroSlides(hp, [...featuredProducts, ...catalogCards]).map((slide) => ({
    ...slide,
    image: vb(slide.image) || slide.image,
    mobileImage: vb(slide.mobileImage) || slide.mobileImage,
  }));
  const sectionCfg = mergeHomeSections(s.homeSections);
  // Show every product in each enabled shelf (no artificial 6/8-card cap): the merchant
  // adds products to a collection and they all appear here. The collection query above
  // already caps at 24 per collection, so this just lifts the shelf display limit.
  const shelves = selectHomeShelves(sectionCfg, {
    featured: featuredProducts,
    "featured-pants": cp(pantsCol),
    bestsellers: cp(bestSellers),
    discounts: discountCandidates,
  }, 24);
  const featuredShelf = shelves.featured || [];
  const pantsShelf = shelves["featured-pants"] || [];
  const bestSellerShelf = shelves.bestsellers || [];
  const discountProducts = shelves.discounts || [];
  const biggestDiscount = discountProducts.reduce((max, product) => Math.max(max, discountPercent(product)), 0);
  // Featured Drops rail: the featured collection first, then the rest of the
  // active catalogue — layered peeking 4:5 cards right under the hero.
  const featuredDrops = pickFeaturedDrops(featuredProducts, catalogCards, 8);
  const categoryShortcuts = sectionCfg.some((section) => section.id === "categories" && section.enabled) && cats.length > 0 ? (
    <nav className="home-category-shortcuts container" aria-label="Shop product categories">
      {cats.map((cat: any) => <Link key={cat.id} href={"/products?category=" + encodeURIComponent(cat.slug)}>{cat.name}</Link>)}
    </nav>
  ) : null;

  const sections: Record<string, React.ReactNode> = {
    hero: (
      <>
        {heroSlides.length > 0 && <>
        {/* Preload the LCP hero image so the browser fetches it at high priority before
            React hydrates (PSI: LCP was 5.0s because the image was discovered late). */}
        <link rel="preload" as="image" href={imgSrc(heroSlides[0].image, 1200)} imageSrcSet={[400, 600, 1000, 1200].map((w) => imgSrc(heroSlides[0].image, w) + " " + w + "w").join(", ")} imageSizes="100vw" fetchPriority="high" />
        <HeroCarousel key="hero" slides={heroSlides} intervalMs={6000} overlay={hp.heroOverlay !== false} />
        {/* 2nd announcement bar at the END of the hero — text from Settings → Homepage */}
        <Announcement text={hp.heroBottomAnnouncement} className="announce-hero-bottom" />
        </>}
        {categoryShortcuts}
      </>
    ),
    "featured-drops": featuredDrops.length ? (
      <section className="featured-drops-section" id="featured-drops" key="featured-drops">
        <div className="container">
          <div className="section-header">
            <span className="eyebrow">01 · Curated Archive</span>
            <h2 className="section-title">Featured Drops</h2>
          </div>
          <FeaturedDropsCarousel drops={featuredDrops} />
        </div>
      </section>
    ) : null,
    featured: featuredShelf.length ? (
      <section className="section container section-tight-top" id="new-arrivals" key="featured">
        <Head no="02" eyebrow="Created for you" title={featuredCol?.title || "New Arrivals"} href={"/collections/" + featuredSlug} />
        <ProductShelf products={featuredShelf} />
      </section>
    ) : null,
    "featured-pants": pantsCol && pantsShelf.length ? (
      <section className="section container section-tight-top" id="created-for-you-pants" key="featured-pants">
        <Head no="03" eyebrow="Created for you" title="Pants" href={"/collections/" + encodeURIComponent(pantsSlug)} />
        <ProductShelf products={pantsShelf} />
      </section>
    ) : null,
    categories: (
      <section className="section container" id="shop-categories" style={{ paddingTop: 0 }} key="categories">
          <Head no="04" eyebrow="Browse" title="Shop by Category" href="/products" />
        {/* SOB category dekhabe: mobile-e swipeable carousel (3 per page), desktop-e full grid */}
        <Carousel className="mobile-only" autoMs={3000}>
          {Array.from({ length: Math.ceil(cats.length / 4) }, (_, i) => (
            <div className="cat-row-4" key={"cp" + i}>{cats.slice(i * 4, i * 4 + 4).map((c, idx) => <CatTile key={c.id} c={c} rd={(i * 4 + idx) % 4} />)}</div>
          ))}
        </Carousel>
        <div className="desktop-only">
          <div className="cat-grid-desktop">
            {cats.map((c, idx) => <CatTile key={c.id} c={c} rd={idx % 4} />)}
          </div>
        </div>
      </section>
    ),
    discounts: discountProducts.length ? (
      <section className="section merch-section merch-sale" id="offers" key="discounts">
        <div className="container">
          <Head no="05" eyebrow="Selected reductions" title="The Discount Edit" href="/products?onsale=1" />
          <div className="merch-context" aria-label="Discount collection summary">
            <span>Live catalogue offers · prices applied automatically</span>
            <strong>Up to {biggestDiscount}% off</strong>
          </div>
          <ProductShelf products={discountProducts} />
        </div>
      </section>
    ) : null,
    promo: hp.promoTitle ? (
      <section className="section container" style={{ paddingTop: 0 }} key="promo">
        <div className="promo-split reveal">
          <div className="ps-img">
            {hp.promoImage && <SmartImg src={vb(hp.promoImage)} alt={hp.promoTitle} sizes="(max-width: 899px) 92vw, 46vw" widths={[600, 1000]} />}
          </div>
          <div className="ps-body">
            <div className="eyebrow" style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <i style={{ display: "inline-block", width: 26, height: 1, background: "var(--accent)" }} />
              Limited time
            </div>
            <h3>{hp.promoTitle}</h3>
            <p>{hp.promoText}</p>
            <Link className="btn" href="/products" style={{ alignSelf: "flex-start" }}>Shop the edit</Link>
          </div>
        </div>
      </section>
    ) : null,
    bestsellers: bestSellerShelf.length ? (
      <section className="section container" style={{ paddingTop: 0 }} key="bestsellers">
        <Head no="08" eyebrow="Customer favourites" title="Best Sellers" href="/collections/best-sellers" />
        <ProductShelf products={bestSellerShelf} />
      </section>
    ) : null,
    winter: winterProducts.length ? (
      <section className="section container merch-section merch-winter" id="winter-limited" style={{ paddingTop: 0 }} key="winter">
        <Head no="09" eyebrow="Winter drop" title="Winter Limited Product" href="/products?category=winter-limited" />
        <div className="merch-context"><span>Limited stock per size</span><strong>Once it's gone, it's gone</strong></div>
        <ProductShelf products={winterProducts} />
      </section>
    ) : null,
    limited: limitedProducts.length ? (
      <section className="section container merch-section merch-limited" id="limited-availability" style={{ paddingTop: 0 }} key="limited">
        <Head no="07" eyebrow="Small quantities" title="Limited Availability" href="/products?avail=1" />
        <div className="merch-context">
          <span>Based on current live inventory</span>
          <strong>Fewest pieces first</strong>
        </div>
        <ProductShelf products={limitedProducts} />
      </section>
    ) : null,
    recently: <RecentlyViewedServer currentId={0} homepage key="recently" />,
    testimonials: reviews.length > 0 ? (
      <section className="section container testimonials" id="customer-reviews" style={{ paddingTop: 0 }} key="testimonials">
        <Head no="06" eyebrow="Reviews" title="What customers say" />
        {/* Same seamless, continuous band on phones, tablets and desktop.
            Clone cards are decorative: assistive technology reads each real
            review once. Reduced-motion visitors get a manually scrollable list. */}
        <div className="qmarquee" role="region" aria-label="Customer reviews" tabIndex={0}>
          <div className="qmarquee-track" role="list" style={{ animationDuration: `${reviewLoop.length * 11}s` }}>
            {[...reviewLoop, ...reviewLoop].map((r, i) => <Quote key={`qm-${i}-${r.id}`} r={r} hidden={i >= reviews.length} />)}
          </div>
        </div>
      </section>
    ) : null,
  };

  return (
    <CartProvider>
      <Announcement text={hp.announcement} />
      <Header storeName={cfg.store?.name || "Store"} categories={navCats(cats)} />
      <main id="main" className="home-main">
      {!sectionCfg.some((section) => section.id === "hero" && section.enabled) && categoryShortcuts}
      {sectionCfg.filter((x) => x.enabled).map((x) => (
        <Fragment key={x.id}>{sections[x.id] ? <SafeSection id={x.id}>{sections[x.id]}</SafeSection> : null}</Fragment>
      ))}
      </main>
      <Footer cfg={{ ...cfg, _nav: { categories: navCats(cats) } }} />
    </CartProvider>
  );
}
