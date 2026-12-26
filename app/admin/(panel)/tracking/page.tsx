import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { getSettings, envFallback } from "@/lib/settings";
import TrackingClient from "./client";
import { META_PII_KEYS } from "@/lib/meta-match";
export const dynamic = "force-dynamic";
export const metadata = { title: "Tracking" };
export default async function TrackingPage(props: { searchParams: Promise<any> }) {
  const searchParams = await props.searchParams;
  await requireAdmin(searchParams, "tracking");
  const s = envFallback(await getSettings(true));
  const events = await db.trackingEvent.findMany({ orderBy: { id: "desc" }, take: 40 });
  const counts = await db.trackingEvent.groupBy({ by: ["name"], _count: { _all: true } });
  const cfg = {
    metaPixelId: s.integrations?.metaPixelId || "",
    hasMetaToken: !!s.integrations?.metaAccessToken,
    testEventCode: s.integrations?.metaTestEventCode || "",
    tiktokPixelId: s.integrations?.tiktokPixelId || "",
    hasTikTokToken: !!s.integrations?.tiktokAccessToken,
    tiktokTestEventCode: s.integrations?.tiktokTestEventCode || "",
    ga4Id: s.integrations?.ga4Id || "",
    gtmId: s.integrations?.gtmId || "",
  };
  const last = events[0];
  const eventsOut = events.map((e) => {
    let matchKeys: string[] = [];
    let piiKeys: string[] = [];
    try {
      const pl = JSON.parse(e.payload || "{}");
      // CAPI rows store matchKeys/piiKeys; browser rows carry what the server forwarded
      // under _matchKeys (the rest of the payload is the funnel data analytics reads).
      if (Array.isArray(pl.matchKeys)) matchKeys = pl.matchKeys;
      if (Array.isArray(pl._matchKeys)) matchKeys = pl._matchKeys;
      if (Array.isArray(pl.piiKeys)) piiKeys = pl.piiKeys;
      else piiKeys = matchKeys.filter((k: string) => (META_PII_KEYS as readonly string[]).includes(k));
    } catch {}
    return { id: e.id, name: e.name, eventId: e.eventId, source: e.source, ok: e.ok, error: e.error, createdAt: e.createdAt.toISOString(), matchKeys, piiKeys };
  });
  /* Meta's diagnostics ("Send missing user data parameters") only count em/ph/fn/ln/ct/
     st/zp — fbp + IP + UA alone is what it flags. This is the same measurement, on our
     own recent CAPI events, so the warning can be verified from the dashboard. */
  const capiRows = eventsOut.filter((e) => e.source === "capi");
  const match = {
    total: capiRows.length,
    withPii: capiRows.filter((e) => e.piiKeys.length > 0).length,
    anonymous: capiRows.filter((e) => e.piiKeys.length === 0).map((e) => e.name).slice(0, 6),
  };
  return <TrackingClient cfg={cfg} events={eventsOut} match={match}
    counts={counts.map((c) => ({ name: c.name, count: c._count._all }))}
    lastEvent={last ? { name: last.name, at: last.createdAt.toISOString(), ok: last.ok } : null} />;
}
