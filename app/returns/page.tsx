import { Header, Footer } from "@/components/chrome";
import { getSettings, publicSettings } from "@/lib/settings";
import { getCategories } from "@/lib/catalog";
import { navCats } from "@/lib/category-tree";
import { telLink } from "@/lib/phone";
import Link from "next/link";
import type { Metadata } from "next";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Returns & Exchange",
  description: "Inspect your order at delivery and learn about SINZO's two-day exchange policy.",
  alternates: { canonical: "/returns" },
};

/* Owner-confirmed terms: inspect and return before the rider leaves; exchange within
   two days for undamaged products with original tags. Do not invent courier fees,
   refund timeframes, or other promises that have not been confirmed. */
export default async function ReturnsPage() {
  const settings = await getSettings();
  const cfg = publicSettings(settings);
  const cats = await getCategories();
  const store: any = cfg.store || {};
  const phone = typeof store.phone === "string" ? store.phone.trim() : "";
  return <>
    <Header storeName={store.name || "Store"} categories={navCats(cats)} />
    <div className="container">
      <div className="policy-head">
        <div className="eyebrow">Help · Policies</div>
        <h1>Returns &amp; Exchange</h1>
        <p className="policy-lead">Please check your product in the presence of the delivery agent. If you need to return it, please do so at the time of delivery, before the agent leaves.</p>
        <div className="policy-facts">
          <div className="policy-fact"><b>At delivery</b><span>Check and return before the rider leaves</span></div>
          <div className="policy-fact"><b>2 days</b><span>Exchange request after delivery</span></div>
          <div className="policy-fact"><b>Original tags</b><span>Required for exchange</span></div>
        </div>
      </div>
      <div className="policy-wrap">
        <nav className="policy-nav" aria-label="On this page">
          <div className="eyebrow">On this page</div>
          <a href="#returns">Returns at delivery</a><a href="#exchange">Exchanges</a><a href="#contact">Contact us</a>
        </nav>
        <div className="policy">
          <section id="returns"><h2>Returns at delivery</h2>
            <p>Check the product with the delivery agent present. If you need to return it, return it at delivery before the agent leaves.</p>
          </section>
          <section id="exchange"><h2>Exchanges</h2>
            <p>Exchanges are available within 2 days of delivery. The product must be undamaged, with all original tags intact. Damaged products or items without their original tags cannot be accepted for exchange.</p>
            <p>Contact us with your order code and the details of the item before arranging an exchange. We will confirm the next steps with you.</p>
          </section>
          <section id="contact"><h2>Contact us</h2>
            {phone && <p><a href={telLink(phone)}>{phone}</a></p>}
            {store.email && <p><a href={"mailto:" + store.email}>{store.email}</a></p>}
            <p><Link href="/track">Track your order</Link></p>
          </section>
        </div>
      </div>
    </div>
    <Footer cfg={{ ...cfg, _nav: { categories: navCats(cats) } }} />
  </>;
}
