/* Server-safe helpers for the Featured Drops rail. Kept out of the client
   component so the homepage (a server component) can build the drop list
   without importing a "use client" module. */

export type FeaturedDrop = {
  id: number;
  title: string;
  slug: string;
  price: number;
  comparePrice?: number | null;
  image?: string | null;
  images?: string[];
  badge?: string | null;
  isNew?: boolean;
  isBestSeller?: boolean;
  sizes?: string[];
};

/* Pick the products that appear in the Featured Drops rail. Prefer the
   featured/new-arrivals collection, then fill with the rest of the active
   catalogue so the rail is never empty when a merchant adds products. */
export function pickFeaturedDrops(featured: any[], catalog: any[], limit = 8): FeaturedDrop[] {
  const seen = new Set<number>();
  const out: FeaturedDrop[] = [];
  const take = (p: any) => {
    if (!p || seen.has(p.id)) return;
    seen.add(p.id);
    out.push({
      id: p.id, title: p.title, slug: p.slug, price: p.price,
      comparePrice: p.comparePrice ?? null, image: p.image, images: p.images,
      badge: p.badge, isNew: p.isNew, isBestSeller: p.isBestSeller,
      sizes: Array.isArray(p.sizes) ? p.sizes : undefined,
    });
  };
  featured.slice(0, limit).forEach(take);
  catalog.filter((p) => p.status === "ACTIVE").slice(0, limit).forEach(take);
  return out.slice(0, limit);
}
