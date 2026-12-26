import { MetadataRoute } from "next";
import { siteBase } from "@/lib/seo";
export default function robots(): MetadataRoute.Robots {
  return {
    /* Customer-private screens stay out of the index even when someone links them:
       /order/success carries an order code, /invoice/<code> prints a receipt and
       /account shows a customer's own orders. */
    rules: [{ userAgent: "*", allow: "/", disallow: ["/admin", "/api", "/checkout", "/cart", "/order/", "/invoice/", "/account"] }],
    sitemap: siteBase() + "/sitemap.xml",
  };
}
