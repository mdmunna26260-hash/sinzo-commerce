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

/* Pick the products that appear in the Featured Drops rail.
   If the merchant has saved featuredDropIds in Settings → Homepage, those
   products are used in that exact order (resolved against the catalogue).
   Otherwise fall back to the featured/new-arrivals collection, then the rest
   of the active catalogue so the rail is never empty. */
export function pickFeaturedDrops(featured: any[], catalog: any[], homepage: Record<string, unknown> | null | undefined, limit = 8): FeaturedDrop[] {
  const byId = new Map(catalog.map((p) => [p.id, p]));
  const featuredById = new Map(featured.map((p) => [p.id, p]));
  const pick = (p: any) => !!p && !!p.id;

  const toDrop = (p: any): FeaturedDrop => ({
    id: p.id, title: p.title, slug: p.slug, price: p.price,
    comparePrice: p.comparePrice ?? null, image: p.image, images: p.images,
    badge: p.badge, isNew: p.isNew, isBestSeller: p.isBestSeller,
    sizes: Array.isArray(p.sizes) ? p.sizes : undefined,
  });

  // Admin-selected product ids take priority, in the order they were picked.
  const ids: number[] = Array.isArray(homepage?.featuredDropIds)
    ? homepage.featuredDropIds.map(Number).filter((n) => Number.isInteger(n) && n > 0)
    : [];
  const seen = new Set<number>();
  const out: FeaturedDrop[] = [];
  for (const id of ids.slice(0, limit)) {
    const p = byId.get(id) || featuredById.get(id);
    if (pick(p) && !seen.has(p.id)) { seen.add(p.id); out.push(toDrop(p)); }
  }
  if (out.length) return out.slice(0, limit);

  // Fallback: featured collection, then the rest of the active catalogue.
  for (const p of featured.slice(0, limit)) {
    if (pick(p) && !seen.has(p.id)) { seen.add(p.id); out.push(toDrop(p)); }
  }
  for (const p of catalog.filter((p) => p.status === "ACTIVE").slice(0, limit)) {
    if (pick(p) && !seen.has(p.id)) { seen.add(p.id); out.push(toDrop(p)); }
  }
  return out.slice(0, limit);
}
