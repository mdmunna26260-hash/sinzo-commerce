import { NextResponse } from "next/server";
import { db } from "@/lib/db";
export const dynamic = "force-dynamic";
/* Public: variant info for cart size/color switching. */
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const productId = Number(sp.get("productId"));
  const size = sp.get("size") || undefined;
  const color = sp.get("color") || undefined;
  if (!productId) return NextResponse.json({ error: "productId required" }, { status: 400 });
  const product = await db.product.findUnique({ where: { id: productId }, select: { price: true, stock: true, preorder: true } });
  if (!product) return NextResponse.json({ error: "Product not found" }, { status: 404 });
  /* stock: 0 rows are included on purpose — the quick-add popover must be able to show a size as
     sold out (like the PDP does) instead of pretending it never existed. */
  const variants = await db.productVariant.findMany({ where: { productId }, select: { id: true, size: true, color: true, price: true, stock: true } });
  const candidate = variants.find((v) => (!size || v.size === size) && (!sp.has("color") || (v.color || "") === (color || "")) && (product.preorder || (product.stock > 0 && v.stock > 0))) || null;
  const match = candidate ? { ...candidate, price: candidate.price ?? product.price, stock: product.preorder ? 99 : Math.min(product.stock, candidate.stock) } : null;
  return NextResponse.json({
    match,
    /* one entry per size — a product with 2 colours would otherwise list every size twice
       in the cart page's size switcher (pre-existing, the old query had the same shape) */
    options: Array.from(new Set(variants.filter((v) => v.stock > 0).map((v) => v.size).filter(Boolean))) as string[],
    variants,
    productStock: product.stock,
    preorder: product.preorder,
  });
}
