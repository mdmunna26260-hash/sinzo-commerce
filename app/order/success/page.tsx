import SuccessReceipt from "./receipt";
import { getSuccessOrder } from "@/lib/success-order";
import { getSettings } from "@/lib/settings";
import { waLink } from "@/lib/phone";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Thank You - Order Received",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};

/* The browser Purchase fires on the checkout page the moment the server confirms
   the order, under the order code — the same event_id as the server CAPI Purchase,
   so Meta dedupes them into one. This page deliberately does not fire it again:
   a second tracker here (under a checkout-minted id) is how one sale used to
   reach Meta twice and get counted twice. */
export default async function SuccessPage(props: {
  searchParams: Promise<{ code?: string; ph?: string }>;
}) {
  const query = await props.searchParams;
  // Prices, items and payment/status labels come from the verified order, never URL totals.
  const order = await getSuccessOrder(query.code, query.ph);
  const settings = await getSettings();
  const support = settings.store?.whatsapp;
  const supportHref = support ? waLink(String(support)) : undefined;
  return <SuccessReceipt order={order} supportHref={supportHref} />;
}
