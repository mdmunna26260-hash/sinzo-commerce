import { db } from "./db";
import {
  cachedLiveBody, checkStatusByConsignment, checkStatusByTracking, courierPhase, mapSteadfastStatus,
  readLiveStatus, rememberLiveBody, statusByInvoice, statusWithReturnByConsignment, trackingsByInvoice,
} from "./steadfast";
import type { CourierPhase, LiveEvent } from "./steadfast";
import { bookedCourierAccount } from "./courier-booking";
import type { CourierAccount } from "./courier-account";
import { deployChannel } from "./deploy-channel";
import { updateOrder } from "./order-mutations";
import { logAudit } from "./auth";
import { emailCustomerStatus } from "./notify";

/* ============ Steadfast → website courier status ============
   One place that answers "where is this parcel", for both the storefront and the admin
   panel, and one place that writes the answer back onto the order.

   Why this exists as its own module:
   • /status_by_cid, /status_by_invoice and /status_by_trackingcode each answer with ONE
     word — no trail. The storefront's "where's my parcel" page therefore had nothing to
     draw whenever those were the only calls we made. The trail lives at
     /trackings_by_invoice/{invoice}, and our invoice is the order code.
   • Only this module may decide that a parcel is Delivered. Writing order.status directly
     from a status poll would skip the atomic stock mutation in updateOrder().
   • The answer is snapshotted onto the order (inside courierTracking, no schema change) so
     a customer opening /track while the courier API is down still sees the last real trail
     instead of an empty card.

   The snapshot is customer-safe by construction: it is built from readLiveStatus(), which
   only ever copies status text, timestamps and place names — never the recipient's name,
   phone or address that the same courier payloads also carry. */

export type SnapshotSource = "consignment" | "invoice" | "tracking" | "stored";

export type CourierSnapshot = {
  raw: string | null;
  label: string;
  tone: "ok" | "warn" | "bad" | "info";
  phase: CourierPhase;
  events: LiveEvent[];
  trackingCode: string | null;
  consignmentId: string | null;
  updatedAt: string | null;
  source: SnapshotSource;
  syncedAt: string;
};

export type OrderForTracking = {
  id: number;
  code: string;
  name?: string | null;
  status?: string;
  email?: string | null;
  total?: number;
  area?: string;
  courierName?: string | null;
  courierConsignmentId?: string | null;
  courierStatus?: string | null;
  courierTracking?: string | null;
};

/* Stored under a namespaced key inside the existing courierTracking JSON so this feature
   needs no database migration: production databases are not migrated automatically, and a
   tracking page must never be the reason a deploy fails to boot. */
const SNAPSHOT_KEY = "szLive";
/* A parcel has ~6–10 real milestones; the cap only guards against a pathological trail. */
const MAX_EVENTS = 20;
const CLOSED = ["CANCELLED", "RETURNED"];
const DELIVERED_RAW = ["delivered", "partial_delivered"];

const isSnapshot = (v: any): v is CourierSnapshot =>
  !!v && typeof v === "object" && typeof v.label === "string" && Array.isArray(v.events) && typeof v.syncedAt === "string";

function parseTracking(raw?: string | null): any {
  try {
    const v = JSON.parse(raw || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}

/** The snapshot written by the last successful courier read, or null. */
export function readSnapshot(courierTracking?: string | null): CourierSnapshot | null {
  const stored = parseTracking(courierTracking)[SNAPSHOT_KEY];
  if (!isSnapshot(stored)) return null;
  const events = stored.events.filter((e: any) => e && typeof e.label === "string").slice(-MAX_EVENTS);
  return {
    raw: typeof stored.raw === "string" ? stored.raw : null,
    label: stored.label,
    tone: ["ok", "warn", "bad", "info"].includes(stored.tone) ? stored.tone : "info",
    phase: typeof stored.phase === "number" || stored.phase === "cancelled" || stored.phase === "returning" ? stored.phase : null,
    events,
    trackingCode: typeof stored.trackingCode === "string" ? stored.trackingCode : null,
    consignmentId: typeof stored.consignmentId === "string" ? stored.consignmentId : null,
    updatedAt: typeof stored.updatedAt === "string" ? stored.updatedAt : null,
    source: "stored",
    syncedAt: stored.syncedAt,
  };
}

/** Merge a fresh snapshot into the existing courierTracking JSON, keeping the raw booking
 *  payload (tracking_code lives there and the admin panel reads it). */
export function withSnapshot(courierTracking: string | null | undefined, snapshot: CourierSnapshot): string {
  const base = parseTracking(courierTracking);
  const slim: CourierSnapshot = {
    raw: snapshot.raw,
    label: snapshot.label,
    tone: snapshot.tone,
    phase: snapshot.phase,
    events: snapshot.events.slice(-MAX_EVENTS),
    trackingCode: snapshot.trackingCode,
    consignmentId: snapshot.consignmentId,
    updatedAt: snapshot.updatedAt,
    source: snapshot.source,
    syncedAt: snapshot.syncedAt,
  };
  return JSON.stringify({ ...base, [SNAPSHOT_KEY]: slim });
}

/** What we can honestly show when the courier cannot be reached: the stored status word. */
function fallback(order: OrderForTracking): CourierSnapshot | null {
  const snapshot = readSnapshot(order.courierTracking);
  if (snapshot) return snapshot;
  if (!order.courierStatus) return null;
  const m = mapSteadfastStatus(order.courierStatus);
  return {
    raw: order.courierStatus,
    label: m.label,
    tone: m.tone,
    phase: courierPhase(order.courierStatus),
    events: [],
    trackingCode: parseTracking(order.courierTracking).tracking_code || null,
    consignmentId: order.courierConsignmentId || null,
    updatedAt: null,
    source: "stored",
    // Unknown age is not the same as "just now": the UI prints a label, not a timestamp.
    syncedAt: "",
  };
}

export type LiveResult = {
  snapshot: CourierSnapshot | null;
  cached: boolean;
  checkedAt: string;
  configured: boolean;
  throttled?: boolean;
  error?: string;
};

/* Live status + trail for one order.
   Order of calls: the single-word status first (it is the authoritative current state),
   then the trail by invoice. If both answer, the trail is what the customer reads and the
   status word is what the rail points at. */
export async function liveForOrder(order: OrderForTracking, opts: { force?: boolean } = {}): Promise<LiveResult> {
  const cid = order.courierConsignmentId ? String(order.courierConsignmentId) : "";
  // A parcel nobody has booked with a courier yet has nothing to ask about: answering from
  // the order row is both cheaper and safer than a blind outbound call.
  if (!cid && !order.courierStatus) {
    const snapshot = fallback(order);
    return { snapshot, cached: false, checkedAt: snapshot?.syncedAt || new Date().toISOString(), configured: true };
  }

  let account: CourierAccount;
  try { account = await bookedCourierAccount(order.id, order.courierName); }
  catch (e: any) {
    // The booking record does not agree with the order label. Guessing an account here
    // could show a stranger's parcel, so show the last stored status instead.
    const snapshot = fallback(order);
    return { snapshot, cached: false, checkedAt: snapshot?.syncedAt || new Date().toISOString(), configured: true, error: String(e?.message || e) };
  }

  const key = `ord:${account}:${order.id}:${cid || order.code}`;
  const hit = cachedLiveBody(key, !!opts.force);
  if (hit) return { snapshot: hit.body as CourierSnapshot, cached: true, checkedAt: new Date(hit.at).toISOString(), configured: true };

  const statusReply = cid
    ? await checkStatusByConsignment(cid, account)
    : await statusByInvoice(order.code, account);
  let trailReply = statusReply.throttled ? { ok: false, configured: true, throttled: true } : await trackingsByInvoice(order.code, account);
  let usedTracking = false;

  let statusLive = readLiveStatus(statusReply.data);
  let trailLive = readLiveStatus(trailReply.data);

  // A consignment whose id lookup failed still has a tracking code printed on the parcel.
  if (!statusLive?.raw && cid) {
    const code = parseTracking(order.courierTracking).tracking_code;
    if (code) {
      const retry = await checkStatusByTracking(String(code), account);
      const retryLive = readLiveStatus(retry.data);
      if (retryLive?.raw) { statusLive = retryLive; usedTracking = true; }
    }
  }

  const events = (trailLive?.events?.length ? trailLive.events : statusLive?.events || []).slice(-MAX_EVENTS);
  const raw = statusLive?.raw || trailLive?.raw || null;
  if (!raw && !events.length) {
    const snapshot = fallback(order);
    return {
      snapshot, cached: false, checkedAt: new Date().toISOString(), configured: statusReply.configured,
      throttled: statusReply.throttled, error: statusReply.error || trailReply.error,
    };
  }

  const m = mapSteadfastStatus(raw);
  const last = events[events.length - 1];
  const snapshot: CourierSnapshot = {
    raw,
    label: raw ? m.label : last?.label || "In Transit",
    tone: raw ? m.tone : "info",
    phase: courierPhase(raw),
    events,
    trackingCode: statusLive?.trackingCode || trailLive?.trackingCode || parseTracking(order.courierTracking).tracking_code || null,
    consignmentId: statusLive?.consignmentId || trailLive?.consignmentId || cid || null,
    updatedAt: statusLive?.updatedAt || last?.at || null,
    source: usedTracking ? "tracking" : cid ? "consignment" : "invoice",
    syncedAt: new Date().toISOString(),
  };
  rememberLiveBody(key, snapshot);
  return { snapshot, cached: false, checkedAt: snapshot.syncedAt, configured: true };
}

/** Ask the return-journey endpoint when a parcel is on its way back, so the shop learns
 *  that the goods are physically in hand (the plain status lookup cannot say that). */
async function withReturnJourney(order: OrderForTracking, snapshot: CourierSnapshot, account: CourierAccount): Promise<CourierSnapshot> {
  const raw = snapshot.raw || "";
  if (!snapshot.consignmentId) return snapshot;
  if (!/^(cancelled|partial_delivered)/.test(raw)) return snapshot;
  if (/_return_/.test(raw)) return snapshot;
  const r = await statusWithReturnByConsignment(snapshot.consignmentId, account);
  const live = readLiveStatus(r.data);
  if (!live?.raw || !/_return_/.test(live.raw)) return snapshot;
  const m = mapSteadfastStatus(live.raw);
  return { ...snapshot, raw: live.raw, label: m.label, tone: m.tone, phase: courierPhase(live.raw) };
}

export type SyncResult = {
  ok: boolean;
  configured: boolean;
  changed: boolean;
  orderStatus?: string;
  live: CourierSnapshot | null;
  error?: string;
};

/* Read the courier and write the result onto the order.
   Delivered is the only transition that goes through updateOrder(), because that is where
   inventory is deducted atomically — a status poll must never bypass it. A parcel the
   courier says it has handed back becomes RETURNED, which restores stock the same way. */
export async function syncOrderCourier(order: OrderForTracking, actor = "courier-sync"): Promise<SyncResult> {
  const before = order.courierStatus || "";
  const live = await liveForOrder(order, { force: true });
  if (!live.snapshot || live.snapshot.source === "stored") {
    return { ok: false, configured: live.configured, changed: false, live: live.snapshot, error: live.error || "Courier status unavailable" };
  }

  let snapshot = live.snapshot;
  try {
    const account = await bookedCourierAccount(order.id, order.courierName);
    snapshot = await withReturnJourney(order, snapshot, account);
  } catch { /* account claim inconsistent: keep the plain status, it is still truthful */ }

  const tracking = withSnapshot(order.courierTracking, snapshot);
  const raw = (snapshot.raw || "").toLowerCase();
  const changed = !!snapshot.raw && snapshot.raw !== before;
  const cls = { code: order.code, total: order.total ?? 0, area: order.area || "INSIDE_DHAKA", courierName: order.courierName || "Steadfast" };
  const who = order.name || "Customer";

  if (DELIVERED_RAW.includes(raw) && !CLOSED.includes(order.status || "") && order.status !== "DELIVERED") {
    await updateOrder(order.id, { courierStatus: snapshot.raw, courierTracking: tracking, status: "DELIVERED", paymentStatus: "PAID" }, actor);
    await logAudit(actor, "COURIER_STATUS", `${order.code}: ${before || "—"} → ${snapshot.raw} (courier confirmed delivery)`).catch(() => {});
    return { ok: true, configured: true, changed: true, orderStatus: "DELIVERED", live: snapshot };
  }

  if (/_return_received$/.test(raw) && !CLOSED.includes(order.status || "")) {
    await updateOrder(order.id, { courierStatus: snapshot.raw, courierTracking: tracking, status: "RETURNED" }, actor);
    await logAudit(actor, "COURIER_STATUS", `${order.code}: ${before || "—"} → ${snapshot.raw} (return received, stock restored)`).catch(() => {});
    return { ok: true, configured: true, changed: true, orderStatus: "RETURNED", live: snapshot };
  }

  await db.order.update({ where: { id: order.id }, data: { courierStatus: snapshot.raw || order.courierStatus || null, courierTracking: tracking } });

  if (changed && order.email && ["picked_up", "in_transit"].includes(raw)) {
    emailCustomerStatus(order.email, who, cls, "shipped").catch(() => {});
  } else if (changed && order.email && ["out_for_delivery", "rider_assigned"].includes(raw)) {
    emailCustomerStatus(order.email, who, cls, "rider").catch(() => {});
  } else if (changed && raw === "cancelled") {
    await logAudit(actor, "COURIER_STATUS", `${order.code}: ${before || "—"} → cancelled (Steadfast)`).catch(() => {});
  }
  return { ok: true, configured: true, changed, orderStatus: order.status, live: snapshot };
}

/* ============ batch sync ============
   Called by the cron endpoint (and by the admin "Sync now" button). A cursor in Settings
   rotates through the open parcels so a busy shop does not sync the same ten rows forever,
   and the batch size keeps us far below the courier's 1,000/minute allowance. */
const CURSOR_KEY = "security.courier-sync.cursor";

const openCourierWhere = () => ({
  channel: deployChannel(),
  status: { notIn: ["DELIVERED", ...CLOSED] },
  OR: [{ courierConsignmentId: { not: null } }, { courierStatus: { not: null } }],
});

const SYNC_SELECT = {
  id: true, code: true, name: true, status: true, email: true, total: true, area: true,
  courierName: true, courierConsignmentId: true, courierStatus: true, courierTracking: true,
} as const;

export type BatchResult = {
  ok: boolean;
  configured: boolean;
  checked: number;
  changed: number;
  delivered: number;
  returned: number;
  failed: number;
  throttled: number;
  rows: Array<{ code: string; status: string; changed: boolean; error?: string }>;
};

export async function syncOpenCourierOrders(opts: { limit?: number; actor?: string } = {}): Promise<BatchResult> {
  const limit = Math.min(Math.max(opts.limit ?? 10, 1), 25);
  const actor = opts.actor || "cron";
  const result: BatchResult = { ok: true, configured: true, checked: 0, changed: 0, delivered: 0, returned: 0, failed: 0, throttled: 0, rows: [] };

  let cursor = 0;
  try {
    const row = await db.setting.findUnique({ where: { key: CURSOR_KEY }, select: { value: true } });
    cursor = Number(row?.value) || 0;
  } catch { cursor = 0; }

  const where = openCourierWhere();
  let rows = await db.order.findMany({ where: { ...where, id: { gt: cursor } }, orderBy: { id: "asc" }, take: limit, select: SYNC_SELECT });
  if (rows.length < limit) {
    const wrapped = await db.order.findMany({ where: { ...where, id: { lte: cursor } }, orderBy: { id: "asc" }, take: limit - rows.length, select: SYNC_SELECT });
    rows = rows.concat(wrapped);
  }
  if (!rows.length) return result;

  let processedId = 0;
  for (const order of rows) {
    result.checked += 1;
    try {
      const one = await syncOrderCourier(order as OrderForTracking, actor);
      if (!one.configured) { result.configured = false; break; }
      if (one.changed) result.changed += 1;
      if (one.orderStatus === "DELIVERED") result.delivered += 1;
      if (one.orderStatus === "RETURNED") result.returned += 1;
      if (!one.ok) result.failed += 1;
      result.rows.push({ code: order.code, status: one.live?.raw || order.courierStatus || "unknown", changed: one.changed, ...(one.ok ? {} : { error: one.error }) });
    } catch (e: any) {
      result.failed += 1;
      result.rows.push({ code: order.code, status: order.courierStatus || "unknown", changed: false, error: String(e?.message || e) });
    }
    processedId = order.id;
  }

  // Advance only past rows we actually looked at: a batch that stopped on a missing API key
  // must not silently skip the parcels behind it.
  if (!processedId) return result;
  const lastId = processedId;
  await db.setting.upsert({
    where: { key: CURSOR_KEY },
    create: { key: CURSOR_KEY, value: String(lastId) },
    update: { value: String(lastId) },
  }).catch(() => {});
  return result;
}
