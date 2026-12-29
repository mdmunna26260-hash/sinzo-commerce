import Link from "next/link";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { ALLOW_URL_TOKEN } from "@/lib/session-token";
import { adminWorkflowHref } from "@/lib/admin-workflow";
import { deployChannel } from "@/lib/deploy-channel";
import { dhakaDayStart, dhakaDateKey, shiftDateKey, STORE_TIME_ZONE } from "@/lib/dhaka-time";
import { reconcileMetaPurchases } from "@/lib/meta-reconcile";
import { getSettings, envFallback } from "@/lib/settings";

export const dynamic = "force-dynamic";
export const metadata = { title: "Ads vs Site" };

const RANGES = [7, 14, 30, 90];

export default async function ReconcilePage(props: { searchParams: Promise<any> }) {
  const searchParams = await props.searchParams;
  await requireAdmin(searchParams, "tracking");
  const rawToken = Array.isArray(searchParams?.t) ? searchParams.t[0] : searchParams?.t;
  const t = ALLOW_URL_TOKEN && typeof rawToken === "string" ? rawToken : "";
  const tk = (path: string) => adminWorkflowHref(path, t);

  const rawDays = Number(Array.isArray(searchParams?.days) ? searchParams.days[0] : searchParams?.days);
  const days = Number.isFinite(rawDays) && rawDays >= 1 && rawDays <= 90 ? Math.floor(rawDays) : 7;
  const now = new Date();
  const start = dhakaDayStart(now, -(days - 1));
  const startKey = dhakaDateKey(start);
  const dayKeys = Array.from({ length: days }, (_, i) => shiftDateKey(startKey, i));
  const ownChannel = deployChannel();

  const [orders, events, settings] = await Promise.all([
    db.order.findMany({
      where: { createdAt: { gte: start } },
      select: { code: true, channel: true, status: true, createdAt: true },
      orderBy: { id: "desc" },
    }),
    /* A Purchase reaches Meta twice by design (browser pixel + server CAPI) and both are
       logged here. `source: "capi"` rows are what the server sent; `source: "browser"`
       rows are what the pixel used, which is how a dedup mismatch becomes visible. */
    db.trackingEvent.findMany({
      where: { name: "Purchase", createdAt: { gte: start } },
      select: { eventId: true, source: true, ok: true, error: true, createdAt: true },
      orderBy: { id: "desc" },
    }),
    getSettings(),
  ]);
  const integrations = (envFallback(settings) as any).integrations || {};
  /* Sends the server refused on purpose (localhost / preview deployment, lib/meta-guard.ts).
     They are logged, not silent — a test checkout must be visible here and nowhere else. */
  const skippedSend = events.filter((e) => e.source === "capi" && !e.ok && (e.error || "").startsWith("skipped:"));
  const testEventCode = String(integrations.metaTestEventCode || "").trim();

  const report = reconcileMetaPurchases({
    orders,
    serverEvents: events.filter((e) => e.source === "capi" && e.ok),
    browserEvents: events.filter((e) => e.source === "browser"),
    ownChannel,
    days: dayKeys,
  });
  const { totals } = report;
  const otherChannel = report.channels.find((c) => c.channel !== ownChannel);

  /* Each line names one measurable reason for the gap, largest first — no guessing. */
  const findings: { tone: "warn" | "info"; title: string; body: string }[] = [];
  if (otherChannel && otherChannel.orders > 0) {
    findings.push({
      tone: "warn",
      title: `Another deployment is selling into the same pixel (${otherChannel.orders} order${otherChannel.orders === 1 ? "" : "s"} from “${otherChannel.channel}”)`,
      body: `This panel is the “${ownChannel}” deployment and each panel isolates its own orders, but both send Purchase to the same Meta dataset. Meta adds them up: ${totals.ownChannel} + ${otherChannel.orders} = ${totals.ownChannel + otherChannel.orders}. Open Orders with “all channels” to see both.`,
    });
  }
  if (!otherChannel || otherChannel.orders === 0) {
    findings.push({
      tone: "info",
      title: "This database holds only one deployment's orders",
      body: `If the VPS and the Vercel deployment use separate databases, the purchases the other shop sends to the same Meta dataset never appear in this table — Meta still counts them. Confirm it in Events Manager: filter Event name = Purchase and look at each event's event_source_url host. A host that is not this site is the other deployment (or another site using the same pixel).`,
    });
  }
  if (totals.orphanEvents > 0) {
    findings.push({
      tone: "warn",
      title: `${totals.orphanEvents} Purchase event${totals.orphanEvents === 1 ? "" : "s"} sent to Meta match no order here`,
      body: "These are real conversion events in the dataset that this database cannot name — the “Send Test Event” button used without a Test Event Code, a manual resend, a legacy event id, or a second shop using the same pixel. Meta counts every one of them.",
    });
  }
  if (totals.pixelOnlyEvents > 0) {
    findings.push({
      tone: "warn",
      title: `${totals.pixelOnlyEvents} browser-pixel event id${totals.pixelOnlyEvents === 1 ? "" : "s"} were never sent by the server`,
      body: "Meta dedupes the pixel copy and the CAPI copy only when both carry the SAME event id. When they differ, one sale is counted twice. Older orders used the checkout id on the pixel and the order code on the server.",
    });
  }
  if (totals.ordersWithoutEvent > 0) {
    findings.push({
      tone: "info",
      title: `${totals.ordersWithoutEvent} order${totals.ordersWithoutEvent === 1 ? "" : "s"} never reached Meta`,
      body: "Meta's number is LOWER than the site for these (CAPI not configured at the time, a failed send, or an order created before tracking was switched on).",
    });
  }
  if (totals.cancelled > 0) {
    findings.push({
      tone: "info",
      title: `${totals.cancelled} order${totals.cancelled === 1 ? "" : "s"} were cancelled/returned after the purchase`,
      body: "Meta keeps a purchase it has already counted; cancelling here does not remove it from Ads Manager. That difference is expected, not a bug.",
    });
  }
  if (skippedSend.length > 0) {
    findings.push({
      tone: "info",
      title: `${skippedSend.length} Purchase${skippedSend.length === 1 ? "" : "s"} were blocked because the order came from a test host`,
      body: "localhost and Vercel preview deployments are refused on purpose (lib/meta-guard.ts) so a test checkout cannot become a conversion in the live dataset. Meta never received these; the orders still exist here. If one of them was a REAL customer, check the host in the log below.",
    });
  }
  if (testEventCode) {
    findings.push({
      tone: "warn",
      title: "A Meta Test Event Code is set — every Purchase is being sent as a TEST event",
      body: `With test_event_code = “${testEventCode}”, Meta routes these events to Test Events and does not count them in Ads Manager. Real purchases stay uncounted until the code is cleared in Settings → Tracking → Meta.`,
    });
  }
  findings.push({
    tone: "info",
    title: `Dates: this table uses ${STORE_TIME_ZONE}`,
    body: "Meta attributes a purchase to the ad click (or view) it credits and shows it in the ad account's own time zone. Set Ads Manager's time zone to Asia/Dhaka and compare day by day — a single day at the edge of the range explains a few orders on its own.",
  });

  const money = "var(--muted)";
  const card = (label: string, value: string | number, hint?: string, tone?: "warn" | "ok") => (
    <div className="acard" style={{ padding: 14 }}>
      <div style={{ fontSize: 11, letterSpacing: ".08em", textTransform: "uppercase", color: money }}>{label}</div>
      <div style={{ fontSize: 26, fontWeight: 700, lineHeight: 1.2, color: tone === "warn" ? "#b3392f" : tone === "ok" ? "#2e6b4f" : undefined }}>{value}</div>
      {hint ? <div style={{ fontSize: 12, color: money }}>{hint}</div> : null}
    </div>
  );

  return (
    <>
      <div className="admin-top">
        <h1>Ads vs Site</h1>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {RANGES.map((r) => (
            <Link key={r} href={tk(`/admin/tracking/reconcile?days=${r}`)} className={"abtn" + (r === days ? " primary" : "")}>{r} days</Link>
          ))}
        </div>
      </div>

      <p style={{ color: money, fontSize: 13.5, marginTop: -4 }}>
        Why Ads Manager and this dashboard can show different order counts — measured, not guessed. Everything below is
        from this database ({STORE_TIME_ZONE} calendar), so it can be compared with your Ads Manager range directly.
      </p>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 12, margin: "14px 0 18px" }}>
        {card("Orders here", totals.orders, `last ${days} days · all channels`)}
        {card(`From “${ownChannel}”`, totals.ownChannel, "this deployment")}
        {card("Other deployment", totals.otherChannel, otherChannel ? `“${otherChannel.channel}” — also counted by Meta` : "none in range", otherChannel ? "warn" : undefined)}
        {card("Purchases sent to Meta", totals.purchaseEvents, `${totals.matchedEvents} matched an order · ${totals.orphanEvents} unmatched`, totals.orphanEvents ? "warn" : "ok")}
        {card("Blocked (test host)", skippedSend.length, skippedSend.length ? "localhost / preview — never reached Meta" : "none — every send was a live visit", skippedSend.length ? "warn" : undefined)}
      </div>

      <div className="adm-cols" style={{ display: "grid", gridTemplateColumns: "1.1fr .9fr", gap: 16, alignItems: "start" }}>
        <div className="acard">
          <div className="acard-h"><h3>Day by day</h3></div>
          <div className="tbl-scroll">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Dhaka date</th>
                  <th>Orders</th>
                  <th>{ownChannel}</th>
                  <th>Other</th>
                  <th>Cancelled</th>
                  <th>Meta events</th>
                </tr>
              </thead>
              <tbody>
                {report.days.map((d) => (
                  <tr key={d.date}>
                    <td><b>{d.date}</b></td>
                    <td>{d.orders}</td>
                    <td>{d.ownChannel}</td>
                    <td style={{ color: d.otherChannel ? "#b3392f" : money }}>{d.otherChannel || "—"}</td>
                    <td style={{ color: d.cancelled ? "#8a6d3b" : money }}>{d.cancelled || "—"}</td>
                    <td>
                      {d.purchaseEvents}
                      {d.orphanEvents > 0 && <span style={{ color: "#b3392f", fontSize: 11 }}> ({d.orphanEvents} orphan)</span>}
                    </td>
                  </tr>
                ))}
                {report.days.length === 0 && <tr><td colSpan={6} style={{ color: money, padding: 20 }}>No data in this range.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="acard-b" style={{ fontSize: 12.5, color: money }}>
            “Meta events” counts the Purchase event ids the SERVER sent and Meta accepted — that is the number Meta
            should attribute to this shop for each day, before the browser pixel's copy of the same event (deduped by id).
          </div>
        </div>

        <div>
          <div className="acard" style={{ marginBottom: 16 }}>
            <div className="acard-h"><h3>What explains the gap</h3></div>
            <div className="acard-b" style={{ fontSize: 13, lineHeight: 1.6 }}>
              {findings.map((f, i) => (
                <div key={i} style={{ marginBottom: 12, paddingLeft: 10, borderLeft: `3px solid ${f.tone === "warn" ? "#b3392f" : "#d9dde5"}` }}>
                  <b>{f.title}</b>
                  <div style={{ color: money }}>{f.body}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="acard">
            <div className="acard-h"><h3>Channels in range</h3></div>
            <div className="acard-b" style={{ fontSize: 13 }}>
              {report.channels.length === 0 && <span style={{ color: money }}>No orders.</span>}
              {report.channels.map((c) => (
                <div key={c.channel} style={{ display: "flex", justifyContent: "space-between", padding: "4px 0", borderBottom: "1px solid var(--line)" }}>
                  <span>{c.channel}{c.channel === ownChannel ? " (this panel)" : ""}</span>
                  <b>{c.orders}</b>
                </div>
              ))}
              <div style={{ marginTop: 10 }}>
                <Link href={tk("/admin/orders?channel=all")} className="abtn">View every channel's orders</Link>
              </div>
            </div>
          </div>
        </div>
      </div>

      {(report.orphanEventIds.length > 0 || report.pixelOnlyEventIds.length > 0 || report.repeatedEventIds.length > 0) && (
        <div className="acard" style={{ marginTop: 16 }}>
          <div className="acard-h"><h3>Event ids to look at</h3></div>
          <div className="acard-b" style={{ fontSize: 12.5, lineHeight: 1.65 }}>
            {report.orphanEventIds.length > 0 && (
              <div style={{ marginBottom: 8 }}>
                <b>Sent to Meta, no matching order:</b>{" "}
                <span style={{ color: money }}>{report.orphanEventIds.join(", ")}</span>
                <div style={{ color: money }}>Test events (no Test Event Code) and legacy ids show up here. Search one in Ads Manager → Events to see exactly what Meta received.</div>
              </div>
            )}
            {report.pixelOnlyEventIds.length > 0 && (
              <div style={{ marginBottom: 8 }}>
                <b>Pixel-only ids (possible double count):</b>{" "}
                <span style={{ color: money }}>{report.pixelOnlyEventIds.join(", ")}</span>
              </div>
            )}
            {report.repeatedEventIds.length > 0 && (
              <div>
                <b>Same id sent more than once (Meta dedupes):</b>{" "}
                <span style={{ color: money }}>{report.repeatedEventIds.map((r) => `${r.eventId} ×${r.sends}`).join(", ")}</span>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="acard" style={{ marginTop: 16 }}>
        <div className="acard-h"><h3>If Meta's number is still higher</h3></div>
        <div className="acard-b" style={{ fontSize: 13, lineHeight: 1.6 }}>
          In Ads Manager → Events → your dataset, filter <b>Event name = Purchase</b> for the same day and open the event
          details. Each row shows the connection method (SERVER / WEBSITE), the event id and the browser/device. Compare
          those ids with the table above: an id that is not in this database was sent by something else — the other
          deployment, a GTM Meta Purchase tag (check the container: it must use <code>meta_event_id</code>, or be
          removed), or a test event.
        </div>
      </div>
    </>
  );
}
