import { db } from "@/lib/db";
import { getSettings, publicSettings } from "@/lib/settings";
import { getCategories } from "@/lib/catalog";
import { navCats } from "@/lib/category-tree";
import { getCustomerSessionFromRequest } from "@/lib/customer-auth";
import { Header, Footer, Announcement } from "@/components/chrome";
import GuestAccount from "./guest";
import AccountClient from "./client";
import { ALLOW_URL_TOKEN } from "@/lib/session-token";
import { loyaltyCfg, pointsValue } from "@/lib/loyalty";

export const dynamic = "force-dynamic";
export const metadata = { title: "My Account" };

export default async function AccountPage(props: { searchParams: Promise<{ ct?: string }> }) {
  const searchParams = await props.searchParams;
  const session = await getCustomerSessionFromRequest(undefined, searchParams?.ct);
  const customer = session ? await db.customer.findUnique({ where: { id: session.id } }) : null;
  const s = await getSettings();
  const cfg = publicSettings(s);
  const cats = await getCategories();
  if (!customer) return (
    <>
      <Announcement text={s.homepage?.announcement} />
      <Header storeName={cfg.store?.name || "Store"} categories={navCats(cats)} />
      <GuestAccount />
      <Footer cfg={{ ...cfg, _nav: { categories: navCats(cats) } }} />
    </>
  );

  const orders = await db.order.findMany({ where: { phone: customer.phone }, include: { items: true }, orderBy: { id: "desc" }, take: 50 });
  /* Rewards strip: points balance only. Referral invite codes removed from customer view. */
  const lcfg = loyaltyCfg(s as any);
  const rewards = {
    enabled: lcfg.enabled, points: customer.points, value: pointsValue(customer.points, lcfg),
    minRedeem: lcfg.minRedeem, redeemPoints: lcfg.redeemPoints,
  };

  return (
    <>
      <Announcement text={s.homepage?.announcement} />
      <Header storeName={cfg.store?.name || "Store"} categories={navCats(cats)} />
      <AccountClient
        customer={{ name: customer.name, phone: customer.phone, email: customer.email, address: customer.address, area: customer.area }}
        rewards={rewards}
        token={ALLOW_URL_TOKEN ? searchParams?.ct || "" : ""}
        orders={orders.map((o) => ({
          code: o.code, status: o.status, total: o.total, paymentMethod: o.paymentMethod, paymentStatus: o.paymentStatus,
          createdAt: o.createdAt.toISOString(), itemCount: o.items.reduce((a, i) => a + i.qty, 0),
          items: o.items.map((i) => ({ title: i.title, qty: i.qty, image: i.image, variant: i.variant })),
        }))}
      />
      <Footer cfg={{ ...cfg, _nav: { categories: navCats(cats) } }} />
    </>
  );
}
