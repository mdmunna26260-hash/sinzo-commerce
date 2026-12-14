import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { productSearchWhere, terms } from "@/lib/search";
import { rateLimit } from "@/lib/auth";
import { getClientIp } from "@/lib/ua";
import { consumeClientTraffic } from "@/lib/client-rate-bucket";
import { variantKey } from "@/lib/variant-key";

export const dynamic = "force-dynamic";
// thumbs render at ~40px — the 300px variant is plenty (saves ~90% of image bytes)
const small = (url: string | null) => {
  if (!url) return null;
  if (url.includes("/uploads/seed/")) return url.replace(/\.jpg$/, "-300.webp");
  const m = url.match(/^\/api\/media\/([a-z0-9]+)$/i);
  return m ? `/api/media/${m[1]}/${variantKey(300)}` : url;
};
const pick = (p: any) => ({ id: p.id, title: p.title, slug: p.slug, image: small(p.images?.[0]?.url || null), price: p.price });

const SELECT = { id: true, title: true, slug: true, price: true, images: { select: { url: true }, orderBy: { position: "asc" }, take: 1 } } as const;

export async function GET(req: Request) {
  const shared = consumeClientTraffic(getClientIp(req));
  if (!shared.allowed) return NextResponse.json({ products: [], popular: false, noResults: true, total: 0, error: "Too many requests, please try again shortly." }, { status: 429, headers: { "Retry-After": String(shared.retryAfter) } });
  // Reduced from 240/min: search still needs room for carrier-grade NAT traffic.
  if (!rateLimit("search:" + getClientIp(req), 160, 60 * 1000)) {
    return NextResponse.json({ products: [], popular: false, noResults: true, total: 0, error: "Too many searches, slow down a little." }, { status: 429 });
  }
  // clamp the query: a 20 KB ?q= used to be passed straight into LIKE
  const q = (new URL(req.url).searchParams.get("q") || "").slice(0, 80).trim();

  // not enough to search on → show the popular rail instead of an empty box
  if (terms(q).length === 0) {
    const popular = await db.product.findMany({ where: { status: "ACTIVE" }, orderBy: { views: "desc" }, take: 8, select: SELECT });
    return NextResponse.json({ products: popular.map(pick), popular: true });
  }

  const base = productSearchWhere(q);
  const found = await db.product.findMany({
    where: { status: "ACTIVE", ...(base ? { AND: [base] } : {}) },
    select: SELECT,
    take: 12,
    orderBy: { views: "desc" },
  });

  // search must never dead-end: fall back to the popular rail with a flag so the
  // UI can render "nothing matched — popular picks" instead of a blank sheet
  if (!found.length) {
    const popular = await db.product.findMany({ where: { status: "ACTIVE" }, orderBy: { views: "desc" }, take: 6, select: SELECT });
    return NextResponse.json({ products: popular.map(pick), popular: false, noResults: true, total: 0 });
  }
  return NextResponse.json({ products: found.map(pick), popular: false, noResults: false, total: found.length });
}
