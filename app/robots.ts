import { MetadataRoute } from "next";
import { siteBase } from "@/lib/seo";
/* Rendered per request, not at build time. Measured on the live site: this file was baked
   into the Docker image (the Dockerfile passes no NEXT_PUBLIC_* build args) and kept
   serving `Sitemap: http://localhost:3000/sitemap.xml` long after the domain was set,
   while /sitemap.xml — which is dynamic — listed the real URLs. A crawler reads robots.txt
   first, so a stale copy here silently orphans the whole catalogue. */
export const dynamic = "force-dynamic";
export default function robots(): MetadataRoute.Robots {
  return {
    /* Customer-private screens stay out of the index even when someone links them:
       /order/success carries an order code, /invoice/<code> prints a receipt and
       /account shows a customer's own orders. */
    rules: [{ userAgent: "*", allow: "/", disallow: ["/admin", "/api", "/checkout", "/cart", "/order/", "/invoice/", "/account"] }],
    sitemap: siteBase() + "/sitemap.xml",
  };
}
