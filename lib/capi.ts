import crypto from "crypto";
import { acquireOutbound } from "./outbound-budget";
import { db } from "./db";
import { getSettings, envFallback } from "./settings";
import { metaEmail, metaPhone, metaPersonName, metaExternalId, metaIp, metaFbp, metaFbc, metaFbcFromClid, hasMetaPii, META_PII_KEYS } from "./meta-match";

export type CapiEvent = {
  eventName: string; // e.g. "Purchase"
  eventId: string;
  apiVersion?: "v26.0";
  requireReceipt?: boolean;
  eventSourceUrl?: string;
  userData?: {
    phone?: string;
    email?: string;
    name?: string; // full name — split into fn/ln automatically
    clientIp?: string;
    userAgent?: string;
    fbp?: string;
    fbc?: string;
    fbclid?: string; // ad click id — fbc is rebuilt from it when the cookie is missing
    externalId?: string;
    visitorId?: string; // anonymous, first-party visitor id shared with the browser pixel
  };
  customData?: Record<string, any>;
};
const sha256 = (v?: string) => {
  if (!v) return undefined;
  const clean = v.trim().toLowerCase();
  if (!clean) return undefined;
  // already a sha256 hex? send as-is (client-side pre-hashed)
  return /^[0-9a-f]{64}$/.test(clean) ? clean : crypto.createHash("sha256").update(clean).digest("hex");
};

/* Builds the `user_data` block Meta matches against. Every value is normalised first
   (lib/meta-match.ts): a phone without the country code, a name with punctuation or an
   IPv4 loopback would be accepted by the API and then match nobody. `pii` reports which
   of Meta's *counted* identifiers survived — fbp/IP/UA alone is what makes Events Manager
   say "send missing user data parameters". */
export function buildMetaUserData(input?: CapiEvent["userData"]): { userData: Record<string, any>; keys: string[]; pii: string[] } {
  const u = input || {};
  const hashes = (v?: string) => (v ? [sha256(v)!] : []);
  const phone = metaPhone(u.phone);
  const email = metaEmail(u.email);
  const { fn, ln } = metaPersonName(u.name);
  const fbc = metaFbc(u.fbc) || metaFbcFromClid(u.fbclid);
  /* external_id joins the browser pixel's advanced matching (same raw value hashed on
     both sides) and, when a phone is known, the phone-derived id this shop has always
     used — so a guest event and a later order land on one profile. */
  const ids = [...new Set([metaExternalId(u.visitorId), metaExternalId(u.externalId)].filter(Boolean) as string[])].map((v) => sha256(v)!);
  const userData: Record<string, any> = {};
  const set = (key: string, value: any) => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value) && !value.length) return;
    userData[key] = value;
  };
  set("em", hashes(email));
  set("ph", hashes(phone));
  set("fn", hashes(fn));
  set("ln", hashes(ln));
  set("external_id", ids);
  // country is a lowercase ISO-2 code. Hashing it is optional; the plain value is valid
  // and keeps the payload readable when Events Manager shows the sample.
  set("country", ["bd"]);
  set("client_ip_address", metaIp(u.clientIp));
  set("client_user_agent", typeof u.userAgent === "string" && u.userAgent.trim() ? u.userAgent.trim().slice(0, 500) : undefined);
  set("fbp", metaFbp(u.fbp));
  set("fbc", fbc);
  const keys = Object.keys(userData);
  return { userData, keys, pii: keys.filter((k) => (META_PII_KEYS as readonly string[]).includes(k)) };
}

export function metaConfigured(): boolean {
  return !!(process.env.META_PIXEL_ID || process.env.META_ACCESS_TOKEN) || false;
}
export async function sendCapi(evt: CapiEvent): Promise<{ ok: boolean; configured: boolean; error?: string; matchKeys?: string[] }> {
  const s = envFallback(await getSettings());
  const pixelId = s.integrations?.metaPixelId;
  const token = s.integrations?.metaAccessToken;
  const testCode = s.integrations?.metaTestEventCode;
  if (!pixelId || !token) {
    await db.trackingEvent.create({ data: { name: evt.eventName, eventId: evt.eventId, source: "capi", payload: JSON.stringify(evt.customData || {}), ok: false, error: "Not Configured: missing Pixel ID or Access Token" } }).catch(() => {});
    return { ok: false, configured: false, error: "Not Configured" };
  }
  /* Advanced matching drives Event Match Quality: em/ph/fn/ln + external_id + country,
     plus fbp/fbc, IP and UA. external_id = the anonymous visitor id and/or the
     phone-derived id, consistent with the browser pixel's advanced matching payload so
     both sides land on the SAME Meta persona. */
  const { userData, keys: matchKeys, pii } = buildMetaUserData(evt.userData);
  if (!hasMetaPii(pii)) {
    // Not fatal (Meta still accepts the event) but it is the exact condition Events
    // Manager reports as "missing user data parameters" — keep it visible in admin.
    console.info(`[capi] ${evt.eventName}: no PII match key (matched on ${matchKeys.join(", ") || "nothing"})`);
  }
  const payload: any = {
    data: [{
      event_name: evt.eventName,
      event_time: Math.floor(Date.now() / 1000),
      event_id: evt.eventId,
      action_source: "website",
      event_source_url: evt.eventSourceUrl,
      user_data: userData,
      custom_data: evt.customData,
    }],
  };
  if (testCode) payload.test_event_code = testCode;
  // Bound outbound volume and in-flight requests across browser and checkout sends.
  const release = acquireOutbound("meta");
  if (!release) return { ok: false, configured: true, error: "Outbound tracking temporarily rate limited", matchKeys };
  try {
    const res = await fetch(`https://graph.facebook.com/${evt.apiVersion || "v18.0"}/${pixelId}/events?access_token=${encodeURIComponent(token)}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(5000),
    });
    const response: any = await res.json().catch(() => ({}));
    // Meta/network errors can echo request details; never persist a credential.
    const redact = (value: string) => value.split(token).join("[redacted]").split(encodeURIComponent(token)).join("[redacted]");
    const json: any = JSON.parse(redact(JSON.stringify(response)));
    const ok = res.ok && !json.error && (!evt.requireReceipt || json.events_received === 1);
    await db.trackingEvent.create({ data: { name: evt.eventName, eventId: evt.eventId, source: "capi", payload: JSON.stringify({ custom: evt.customData, matchKeys, piiKeys: pii, response: json }), ok, error: json.error?.message } }).catch(() => {});
    return { ok, configured: true, error: json.error?.message || (evt.requireReceipt && !ok ? "Meta did not confirm one event" : undefined), matchKeys };
  } catch (e: any) {
    const error = String(e?.message || e).split(token).join("[redacted]").split(encodeURIComponent(token)).join("[redacted]");
    await db.trackingEvent.create({ data: { name: evt.eventName, eventId: evt.eventId, source: "capi", payload: JSON.stringify({ custom: evt.customData, matchKeys, piiKeys: pii }), ok: false, error } }).catch(() => {});
    return { ok: false, configured: true, error, matchKeys };
  } finally { release(); }
}
