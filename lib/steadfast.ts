import { acquireOutbound } from "./outbound-budget";
import { CourierAccount, isCourierAccount } from "./courier-account";
import { courierCollectAmount } from "./courier-order";
import { getSettings, envFallback } from "./settings";

/* Steadfast Courier API client (official V1 docs).
   Auth = CUSTOM HEADERS: "Api-Key" + "Secret-Key" (NOT Basic auth).
   Base: https://portal.packzy.com/api/v1 (configurable in Settings > Courier). */
type Cfg = { apiUrl: string; apiKey: string; secretKey: string; configured: boolean };

export async function steadfastCfg(account: CourierAccount = "primary"): Promise<Cfg> {
  if (!isCourierAccount(account)) throw new Error("Invalid Steadfast account");
  const s = envFallback(await getSettings());
  const c = s.courier || {};
  const apiUrl = c.apiUrl || "https://portal.packzy.com/api/v1";
  // Each slot has its own credentials. Never use account 1 for an unconfigured slot.
  const apiKey = (account === "tertiary" ? c.thirdApiKey : account === "secondary" ? c.secondApiKey : c.apiKey) || "";
  const secretKey = (account === "tertiary" ? c.thirdSecretKey : account === "secondary" ? c.secondSecretKey : c.secretKey) || "";
  return { apiUrl: apiUrl.replace(/\/+$/, ""), apiKey, secretKey, configured: !!(apiKey && secretKey) };
}
function authHeaders(cfg: { apiKey: string; secretKey: string }) {
  return { "Api-Key": cfg.apiKey, "Secret-Key": cfg.secretKey, "Content-Type": "application/json", Accept: "application/json" };
}

export async function createConsignment(order: any, account: CourierAccount = "primary"): Promise<{ ok: boolean; configured: boolean; data?: any; error?: string; safeToRetry?: boolean }> {
  let codAmount: number;
  try { codAmount = courierCollectAmount(order); }
  catch (error) { return { ok: false, configured: true, safeToRetry: true, error: error instanceof Error ? error.message : "Review order before courier booking." }; }
  const cfg = await steadfastCfg(account);
  if (!cfg.configured) return { ok: false, configured: false, safeToRetry: true, error: "Not Configured: add Steadfast API Key & Secret in Admin > Settings > Courier" };
  const body = {
    invoice: order.code,
    recipient_name: order.name,
    recipient_phone: order.phone,
    recipient_address: order.address,
    cod_amount: codAmount,
    note: order.notes || "",
  };
  try {
    const res = await fetch(cfg.apiUrl + "/create_order", {
      method: "POST", headers: authHeaders(cfg), body: JSON.stringify(body), signal: AbortSignal.timeout(30000), cache: "no-store",
    });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok || json.status >= 400) return { ok: false, configured: true, error: json.message || `HTTP ${res.status}` };
    // normalize: { status:200, consignment: { consignment_id, tracking_code, delivery status... } }
    const c = json.consignment || {};
    return { ok: true, configured: true, data: {
      consignment_id: c.consignment_id ?? json.consignment_id,
      tracking_code: c.tracking_code ?? json.tracking_code,
      delivery_status: c.status ?? json.delivery_status ?? "in_review",
      raw: json,
    } };
  } catch (e: any) { return { ok: false, configured: true, error: String(e?.message || e) }; }
}

/* One GET helper for every read-only courier endpoint. The three status lookups, the
   invoice lookups and the tracking trail all answer the same way, so the shared plumbing
   (credentials per account, outbound budget, timeout, JSON parse) lives once. */
type StatusReply = { ok: boolean; configured: boolean; data?: any; error?: string; throttled?: boolean };

async function courierGet(path: string, account: CourierAccount): Promise<StatusReply> {
  const cfg = await steadfastCfg(account);
  if (!cfg.configured) return { ok: false, configured: false, error: "Not Configured" };
  const release = acquireOutbound("steadfast-status");
  if (!release) return { ok: false, configured: true, throttled: true, error: "Courier status temporarily rate limited" };
  try {
    const res = await fetch(`${cfg.apiUrl}${path}`, {
      headers: authHeaders(cfg), signal: AbortSignal.timeout(20000), cache: "no-store",
    });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok || json.status >= 400) return { ok: false, configured: true, data: json, error: json.message || `HTTP ${res.status}` };
    return { ok: true, configured: true, data: json }; // { status:200, delivery_status } | { status:200, tracking:[…] }
  } catch (e: any) { return { ok: false, configured: true, error: String(e?.message || e) }; }
  finally { release(); }
}

export async function checkStatusByTracking(trackingCode: string, account: CourierAccount = "primary"): Promise<StatusReply> {
  return courierGet(`/status_by_trackingcode/${encodeURIComponent(trackingCode)}`, account);
}

export async function checkStatusByConsignment(consignmentId: string, account: CourierAccount = "primary"): Promise<StatusReply> {
  return courierGet(`/status_by_cid/${encodeURIComponent(consignmentId)}`, account);
}

/* Status by our own invoice number — which is the order code we send when booking.
   This is what makes a parcel booked by hand in the Steadfast dashboard (no consignment
   id on our side) trackable at all, and it is the documented lookup for that case. */
export async function statusByInvoice(invoice: string, account: CourierAccount = "primary"): Promise<StatusReply> {
  return courierGet(`/status_by_invoice/${encodeURIComponent(invoice)}`, account);
}

/* The only endpoint that returns a trail instead of a single word. Documented shape:
     { status: 200, tracking: [{ consignment_id, tracking_type, text, created_at }, …] }
   Older/newer builds might drop the wrapper and answer with the bare array, so
   readLiveStatus() accepts either. "No trail yet" is a normal answer for a parcel that
   was just booked, and must not be reported as a courier failure. */
export async function trackingsByInvoice(invoice: string, account: CourierAccount = "primary"): Promise<StatusReply> {
  return courierGet(`/trackings_by_invoice/${encodeURIComponent(invoice)}`, account);
}

/* Same as the consignment status, but a parcel on its way BACK says how far back it has
   come: cancelled_return_processing → …_rider_assigned → …_received. The last one is the
   only signal that the goods are physically with the merchant again, so it is what lets
   the shop restore stock instead of guessing. */
export async function statusWithReturnByConsignment(consignmentId: string, account: CourierAccount = "primary"): Promise<StatusReply> {
  return courierGet(`/status_with_return_status_by_cid/${encodeURIComponent(consignmentId)}`, account);
}

export async function checkBalance(account: CourierAccount = "primary"): Promise<{ ok: boolean; configured: boolean; data?: any; error?: string }> {
  const cfg = await steadfastCfg(account);
  if (!cfg.configured) return { ok: false, configured: false, error: "Not Configured" };
  try {
    const res = await fetch(cfg.apiUrl + "/get_balance", { headers: authHeaders(cfg), signal: AbortSignal.timeout(20000), cache: "no-store" });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok || json.status >= 400) return { ok: false, configured: true, error: json.message || `HTTP ${res.status}`, data: json };
    return { ok: true, configured: true, data: json }; // { status:200, current_balance }
  } catch (e: any) { return { ok: false, configured: true, error: String(e?.message || e) }; }
}

// Health check: real /get_balance call — 200 = credentials accepted.
export async function testConnection(account: CourierAccount = "primary"): Promise<{ ok: boolean; configured: boolean; detail: string; data?: any; error?: string }> {
  const cfg = await steadfastCfg(account);
  if (!cfg.configured) return { ok: false, configured: false, detail: "API Key & Secret Key din" };
  const r = await checkBalance(account);
  if (r.ok) return { ok: true, configured: true, detail: `Connected ✓ (balance: ৳${r.data?.current_balance ?? "?"})`, data: r.data };
  return { ok: false, configured: true, detail: r.error || "API unreachable", data: r.data };
}

/* Friendly status mapping for customer-facing tracking (Steadfast raw → label).
   The full documented vocabulary is covered, including the four *_approval_pending states
   (the rider has marked an outcome, Steadfast has not confirmed it yet — so they must not
   read as a finished delivery) and the return journey, which used to fall through to the
   generic "Cancelled_return_processing" word-salad. */
export function mapSteadfastStatus(raw?: string | null): { label: string; tone: "ok" | "warn" | "bad" | "info" } {
  const s = (raw || "").toLowerCase().trim();
  if (!s) return { label: "Unknown", tone: "info" };
  // return journey: "cancelled_return_received" and friends
  if (/_return_(processing|rider_assigned|received)$/.test(s)) {
    const stage = s.split("_return_")[1];
    if (stage === "received") return { label: "Returned — parcel back at the shop", tone: "bad" };
    if (stage === "rider_assigned") return { label: "Return rider assigned", tone: "warn" };
    return { label: "Coming back to the shop", tone: "warn" };
  }
  if (s === "delivered") return { label: "Delivered", tone: "ok" };
  if (s === "partial_delivered") return { label: "Partially Delivered", tone: "warn" };
  if (s === "delivered_approval_pending") return { label: "Delivered — awaiting courier confirmation", tone: "warn" };
  if (s === "partial_delivered_approval_pending") return { label: "Partially delivered — awaiting confirmation", tone: "warn" };
  if (s === "cancelled") return { label: "Cancelled", tone: "bad" };
  if (s === "cancelled_approval_pending") return { label: "Cancelled — awaiting courier confirmation", tone: "warn" };
  if (s === "unknown_approval_pending") return { label: "Outcome not confirmed yet", tone: "warn" };
  if (s.endsWith("_approval_pending")) return { label: "Awaiting courier confirmation", tone: "warn" };
  if (s === "hold") return { label: "On Hold", tone: "warn" };
  if (s === "in_review") return { label: "Pending — Picked Up Soon", tone: "info" };
  if (s === "pending") return { label: "Pending", tone: "info" };
  if (s === "picked_up") return { label: "Picked Up", tone: "info" };
  if (s === "in_transit") return { label: "In Transit", tone: "info" };
  if (s === "out_for_delivery" || s === "rider_assigned") return { label: "Out for Delivery", tone: "info" };
  if (s === "exceptional") return { label: "Exception at courier — contact support", tone: "bad" };
  if (s === "unknown") return { label: "Status Unknown — Contact Support", tone: "warn" };
  const words = raw!.replace(/[_-]+/g, " ").trim();
  return { label: words.charAt(0).toUpperCase() + words.slice(1), tone: "info" };
}

/* Where the parcel is, as four steps a shopper can follow. Kept separate from the label
   so the storefront rail and the admin pill never disagree about "how far along am I".
   0 booked · 1 picked up · 2 in transit · 3 out for delivery · 4 delivered,
   or "cancelled"/"returning" for the two branches that leave the happy path.
   null = the courier said something we do not recognise; show the label only. */
export type CourierPhase = number | "cancelled" | "returning" | null;
export function courierPhase(raw?: string | null): CourierPhase {
  const s = (raw || "").toLowerCase().trim();
  if (!s) return null;
  if (/_return_(processing|rider_assigned|received)$/.test(s)) return "returning";
  if (s === "delivered" || s === "partial_delivered" || s === "delivered_approval_pending") return 4;
  if (s === "cancelled" || s === "cancelled_approval_pending" || s === "exceptional") return "cancelled";
  if (s === "out_for_delivery" || s === "rider_assigned" || s === "partial_delivered_approval_pending") return 3;
  if (s === "in_transit") return 2;
  if (s === "picked_up") return 1;
  if (s === "in_review" || s === "pending" || s === "hold") return 0;
  return null;
}

/* ============ FREE Steadfast fraud check (merchant web feature) ============
   Steadfast's own merchant dashboard has a free fraud lookup at
   /user/frauds/check/{phone}. It needs the merchant's WEB login (email +
   password, same as portal.packzy.com) — not the API keys. We reproduce that
   flow server-side: CSRF login → JSON stats {total_delivered, total_cancelled}.
   Session cookies are cached ~25 min so we don't log in on every check. */

type StfSession = { cookie: string; at: number };
let stfSession: StfSession | null = null;
/* One in-flight login, shared by every caller. `stfSession` is a module-level cache, so
   before this guard N concurrent fraud checks all saw the session as expired, all hit the
   merchant login page at once, and each overwrote the cookie the others had just started
   using. Await the same promise instead of racing to replace it. */
let stfLoginInFlight: Promise<string> | null = null;

async function stfLoginOnce(email: string, password: string): Promise<string> {
  if (!stfLoginInFlight) {
    stfLoginInFlight = stfLogin(email, password).finally(() => { stfLoginInFlight = null; });
  }
  return stfLoginInFlight;
}

export async function stfWebCfg() {
  const s = envFallback(await getSettings());
  const c = s.courier || {};
  const email = String(c.stfEmail || "").trim();
  const password = String(c.stfPassword || "").trim();
  return { email, password, configured: !!(email && password) };
}

function mergeCookies(...sets: string[]): string {
  const map = new Map<string, string>();
  for (const set of sets) {
    for (const kv of set.split("; ")) {
      const i = kv.indexOf("=");
      if (i > 0) map.set(kv.slice(0, i), kv.slice(i + 1));
    }
  }
  return Array.from(map.entries()).map(([k, v]) => `${k}=${v}`).join("; ");
}

async function stfLogin(email: string, password: string): Promise<string> {
  const r0 = await fetch("https://steadfast.com.bd/login", { redirect: "manual", signal: AbortSignal.timeout(20000), cache: "no-store" });
  const html = await r0.text();
  const token = /name="_token"\s+value="(.*?)"/.exec(html)?.[1] || /name="_token" value="(.*?)"/.exec(html)?.[1];
  if (!token) throw new Error("Steadfast login page changed (no CSRF token)");
  const c0 = r0.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const r1 = await fetch("https://steadfast.com.bd/login", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: c0,
      Referer: "https://steadfast.com.bd/login",
      "User-Agent": "Mozilla/5.0 (compatible; SINZO/1.0)",
    },
    body: new URLSearchParams({ _token: token, email, password }),
    redirect: "manual",
    signal: AbortSignal.timeout(20000),
  });
  const c1 = r1.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const cookie = mergeCookies(c0, c1);
  const okLogin = r1.ok || (r1.status >= 300 && r1.status < 400);
  if (!okLogin || !cookie.includes("session")) throw new Error("Steadfast web login failed — check merchant email/password");
  return cookie;
}

export type FreeFraudResult = { configured: boolean; ok: boolean; provider: string; summary?: { total: number; success: number; cancel: number; successRate?: number }; error?: string };

export async function steadfastFreeFraudCheck(phone: string): Promise<FreeFraudResult> {
  const cfg = await stfWebCfg();
  if (!cfg.configured) return { configured: false, ok: false, provider: "Steadfast (free)", error: "Add merchant web email & password in Settings > Courier" };
  const run = async (): Promise<FreeFraudResult> => {
    if (!stfSession) throw new Error("no-session");
    const r = await fetch(`https://steadfast.com.bd/user/frauds/check/${encodeURIComponent(phone)}`, {
      headers: { Cookie: stfSession.cookie, Accept: "application/json", "User-Agent": "Mozilla/5.0 (compatible; SINZO/1.0)" },
      redirect: "manual",
      signal: AbortSignal.timeout(20000),
    });
    if (r.status === 302 || r.status === 401 || r.status === 419) throw new Error("session-expired");
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.message || `HTTP ${r.status}`);
    const success = Number(j.total_delivered) || 0;
    const cancel = Number(j.total_cancelled) || 0;
    const total = success + cancel;
    return {
      configured: true, ok: true, provider: "Steadfast (free)",
      summary: { total, success, cancel, successRate: total ? Math.round((success / total) * 1000) / 10 : 0 },
    };
  };
  try {
    if (!stfSession || Date.now() - stfSession.at > 25 * 60 * 1000) {
      stfSession = { cookie: await stfLoginOnce(cfg.email, cfg.password), at: Date.now() };
    }
    return await run();
  } catch (e: any) {
    stfSession = null; // force fresh login next time
    // one retry (first attempt may have used a stale session)
    if (String(e?.message) !== "no-session") {
      try {
        stfSession = { cookie: await stfLoginOnce(cfg.email, cfg.password), at: Date.now() };
        return await run();
      } catch (e2: any) {
        return { configured: true, ok: false, provider: "Steadfast (free)", error: String(e2?.message || e2) };
      }
    }
    return { configured: true, ok: false, provider: "Steadfast (free)", error: String(e?.message || e) };
  }
}

/* ============ live status, normalized for the storefront ============
   The courier payload is not stable across API versions: the status can sit at the top
   level or under `data`/`result`, and the event list may be called tracking_history,
   events or status_history with date/time/created_at. So we look the same three things
   up in every place they might be, and read ONLY customer-safe fields — the raw response
   also carries the recipient's name, phone and address, and none of that may leave a
   public tracking endpoint. */
export type LiveEvent = { label: string; at: string | null; location: string | null };
export type LiveStatus = {
  raw: string | null;
  label: string;
  tone: "ok" | "warn" | "bad" | "info";
  events: LiveEvent[];
  courier: string | null;
  consignmentId: string | null;
  trackingCode: string | null;
  updatedAt: string | null;
  phase: CourierPhase;
};

const HISTORY_KEYS = ["tracking_history", "history", "events", "status_history", "trackings", "timeline", "status_list", "tracking", "logs", "items"];
const isObj = (v: any) => !!v && typeof v === "object" && !Array.isArray(v);

function firstString(objs: any[], keys: string[]): string | null {
  for (const o of objs) {
    if (!o) continue;
    for (const k of keys) {
      const v = o[k];
      if (typeof v === "string" && v.trim()) return v.trim();
      // ids are often numeric; keep them as text so the UI can print them verbatim
      if (typeof v === "number" && Number.isFinite(v)) return String(v);
    }
  }
  return null;
}

/** "2026-09-15 11:20:00" parses in Chrome but not Safari — normalise the space before Date(). */
export function parseCourierDate(s?: string | null): Date | null {
  if (!s) return null;
  const raw = String(s).trim();
  if (!raw) return null;
  const isoish = /\d{4}-\d{2}-\d{2}[ T]\d{2}:/.test(raw) && !/Z|[+-]\d{2}:?\d{2}$/.test(raw) ? raw.replace(" ", "T") : raw;
  const d = new Date(/^\d+$/.test(isoish) ? Number(isoish) * (isoish.length <= 10 ? 1000 : 1) : isoish);
  return isNaN(d.getTime()) ? null : d;
}

export function readLiveStatus(json: any): LiveStatus | null {
  // /trackings_by_invoice answers with the bare array in some builds; treat it as the trail.
  if (Array.isArray(json)) json = { tracking: json };
  if (!isObj(json)) return null;
  const objs = [json, isObj(json.data) ? json.data : null, isObj(json.result) ? json.result : null, isObj(json.consignment) ? json.consignment : null].filter(Boolean) as any[];
  // `status` on these payloads is usually the HTTP code (200), so it is deliberately not a status key.
  const raw = firstString(objs, ["delivery_status", "current_status", "courier_status", "order_status", "consignment_status"]);
  let rows: any[] = [];
  for (const o of objs) {
    for (const k of HISTORY_KEYS) {
      if (Array.isArray(o?.[k]) && o[k].length) { rows = o[k]; break; }
    }
    if (rows.length) break;
  }

  const events: LiveEvent[] = rows
    .filter((e: any) => isObj(e) || typeof e === "string")
    .map((e: any) => {
      const one = typeof e === "string" ? { status: e } : e;
      // `text` is what /trackings_by_invoice calls the human sentence ("Parcel received at
      // Dhanmondi hub."), so it is read after the enum-ish keys but before giving up.
      const v = firstString([one], ["status", "state", "delivery_status", "title", "message", "description", "note", "text"]) || "";
      return {
        label: mapSteadfastStatus(v).label,
        at: firstString([one], ["date", "time", "created_at", "updated_at", "status_date", "event_time", "at"]),
        location: firstString([one], ["location", "area", "city", "branch", "station", "center", "from", "warehouse"]),
        _d: parseCourierDate(firstString([one], ["date", "time", "created_at", "updated_at", "status_date", "event_time", "at"]))?.getTime() ?? null,
      };
    });
  // chronological, oldest first — the UI renders a top-down trail with the newest at the end.
  events.sort((a: any, b: any) => (a._d ?? 0) - (b._d ?? 0));
  for (const e of events) delete (e as any)._d;
  const trimmed = (events.length > 14 ? events.slice(-14) : events) as LiveEvent[];

  if (!raw && !trimmed.length) return null;
  const m = mapSteadfastStatus(raw);
  const last = trimmed[trimmed.length - 1];
  return {
    raw: raw ?? null,
    // if the header status is missing but a trail exists, the newest event is the truth.
    label: raw ? m.label : last?.label || "In Transit",
    tone: raw ? m.tone : "info",
    events: trimmed,
    courier: firstString(objs, ["courier_name", "courier", "service_name", "provider"]),
    consignmentId: firstString(objs, ["consignment_id", "consignmentId", "cid"]),
    trackingCode: firstString(objs, ["tracking_code", "trackingCode", "tracking_number", "waybill"]),
    updatedAt: firstString(objs, ["updated_at", "status_updated_at", "last_update", "last_updated"]) || last?.at || null,
    phase: courierPhase(raw),
  };
}

/* Short-lived live cache, shared by every caller that hits the courier for a status.
   Two reasons: the customer's "refresh" button must not turn into a Steadfast hammer,
   and the public tracking endpoint's per-IP limiter (15/min) would otherwise be burned by
   one impatient shopper. Keyed by whichever identifier we asked about. In-process only —
   a cold instance simply re-reads the courier, which is the correct fallback. */
const LIVE_TTL_MS = 60_000;
const liveCache = new Map<string, { at: number; body: any }>();

export function cachedLiveBody(key: string, force = false): { body: any; at: number } | null {
  if (force) return null;
  const hit = liveCache.get(key);
  return hit && Date.now() - hit.at < LIVE_TTL_MS ? { body: hit.body, at: hit.at } : null;
}

export function rememberLiveBody(key: string, body: any) {
  if (liveCache.size > 500) liveCache.clear(); // cheap bound; keys are shopper-supplied
  liveCache.set(key, { at: Date.now(), body });
}
