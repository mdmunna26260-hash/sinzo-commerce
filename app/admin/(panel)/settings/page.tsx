import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { getSettings, envFallback } from "@/lib/settings";
import { maskAdminSettings } from "@/lib/settings-values";
import SettingsClient from "./client";
export const dynamic = "force-dynamic";
export const metadata = { title: "Settings" };

export default async function SettingsPage(props: { searchParams: Promise<any> }) {
  const searchParams = await props.searchParams;
  const user = await requireAdmin(searchParams, "settings");
  const raw = envFallback(await getSettings(true));
  const s = maskAdminSettings(raw);
  if (s.checkout) delete s.checkout.giftWrapFee;
  const courierCfg = s.courier;
  const notificationsCfg = s.notifications;
  const hasCourier = !!(raw.courier?.apiKey && raw.courier?.secretKey);
  const userCount = await db.user.count();
  const collections = await db.collection.findMany({ select: { title: true, slug: true }, orderBy: { id: "asc" } });
  const products = await db.product.findMany({ where: { status: "ACTIVE" }, select: { id: true, title: true }, orderBy: [{ position: "asc" }, { id: "desc" }] });
  return <SettingsClient user={user} userCount={userCount} hasCourier={hasCourier} collections={collections} products={products} groups={{
    store: s.store, theme: s.theme, shipping: s.shipping, homepage: s.homepage,
    checkout: s.checkout, fraud: s.fraud, seo: s.seo, maintenance: s.maintenance, courier: courierCfg,
    notifications: notificationsCfg, integrations: s.integrations, homeSections: s.homeSections,
    spinWheel: s.spinWheel || { enabled: false },
    policies: s.policies || {}, // legacy settings are retained but no longer published
  }} />;
}
