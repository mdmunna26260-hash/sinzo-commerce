/* Meta (Facebook) match-key normalisation — ONE place for every CAPI sender.

   WHY THIS FILE EXISTS
   --------------------
   Meta hashes customer identifiers and looks for the same hash on its side. Two silent
   format mistakes made server events unmatchable even when the data WAS being sent:

     1. Phone numbers went out as the local BD format ("01712345678"). Meta's spec wants
        the full international number, digits only, country code included
        ("8801676450711"). sha256("01712345678") can never equal sha256("8801676450711"),
        so every Purchase/AddToCart that carried a phone still matched nobody.
     2. Names arrived with punctuation/emoji ("Md. Rakib 🛍") and full-name values were
        hashed concatenated. Meta compares the first/last name separately.

   Anything that cannot be hashed in Meta's format is DROPPED here rather than sent as
   noise: a wrong hash is worse than no hash, because Meta logs it as a failed match and
   the value can never join the customer's profile.

   No imports beyond the IP helpers: this module is used by the CAPI sender, the browser
   event route and the order webhook, and it must stay dependency-free.
*/

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/* Meta wants 8–15 digits, no "+", no spaces. */
const PHONE_DIGITS = /^\d{8,15}$/;
/* _fbp: fb.1.<creation ms>.<random>. _fbc: fb.1.<click ms>.<fbclid>. */
const FBP = /^fb\.\d{1,3}\.\d{1,16}\.\d{1,32}$/;
const FBC = /^fb\.\d{1,3}\.\d{1,16}\.[A-Za-z0-9_-]{1,512}$/;
const EXTERNAL_ID = /^[a-z0-9][a-z0-9._:-]{1,127}$/;

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const IPV6 = /^(([0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|([0-9a-f]{1,4}:){1,7}:|([0-9a-f]{1,4}:){1,6}:[0-9a-f]{1,4}|([0-9a-f]{1,4}:){1,5}(:[0-9a-f]{1,4}){1,2}|([0-9a-f]{1,4}:){1,4}(:[0-9a-f]{1,4}){1,3}|([0-9a-f]{1,4}:){1,3}(:[0-9a-f]{1,4}){1,4}|([0-9a-f]{1,4}:){1,2}(:[0-9a-f]{1,4}){1,5}|[0-9a-f]{1,4}:((:[0-9a-f]{1,4}){1,6})|:((:[0-9a-f]{1,4}){1,7}|:))$/;

/* Meta's diagnostics only count these as "user data parameters": email, phone, gender,
   date of birth, first name, last name, city, state, zip. A payload with fbp + IP + UA
   is still reported as "missing user data", which is exactly the warning this shop saw. */
export const META_PII_KEYS = ["em", "ph", "fn", "ln", "ge", "db", "ct", "st", "zp"] as const;

export function hasMetaPii(keys: string[] | undefined): boolean {
  return Array.isArray(keys) && keys.some((k) => (META_PII_KEYS as readonly string[]).includes(k));
}

/* BD numbers are stored locally: 01712345678. Meta needs 8801676450711.
   Accepts "+880…", "880…", "01…", "1XXXXXXXXX" and anything with spaces/dashes. */
export function metaPhone(raw?: string | null): string | undefined {
  let digits = String(raw ?? "").replace(/[^0-9]/g, "");
  if (!digits) return undefined;
  if (digits.startsWith("880")) {
    // 880 1XXXXXXXXX → already international; drop a duplicated leading zero ("88001…")
    if (digits.startsWith("8800")) digits = "880" + digits.slice(4);
  } else if (digits.startsWith("00") && digits.length > 12) {
    digits = digits.slice(2); // 00880…
  } else if (digits.length === 11 && digits.startsWith("01")) {
    digits = "880" + digits.slice(1);
  } else if (digits.length === 10 && /^1[3-9]/.test(digits)) {
    digits = "880" + digits;
  }
  return PHONE_DIGITS.test(digits) ? digits : undefined;
}

export function metaEmail(raw?: string | null): string | undefined {
  const v = String(raw ?? "").trim().toLowerCase();
  if (!v || v.length > 254 || !EMAIL.test(v)) return undefined;
  return v;
}

/* Meta compares fn and ln separately and expects latin letters only. A Bangla-only name
   hashes to nothing Meta can match, so it is dropped instead of being sent as a value
   that will always miss. */
export function metaPersonName(full?: string | null): { fn?: string; ln?: string } {
  const clean = (part: string) =>
    part.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z]/g, "").toLowerCase();
  const parts = String(full ?? "")
    .trim()
    .split(/\s+/)
    .map(clean)
    .filter((p) => p.length >= 2);
  if (!parts.length) return {};
  if (parts.length === 1) return { fn: parts[0] };
  return { fn: parts[0], ln: parts[parts.length - 1] };
}

/* external_id is your own stable id (an anonymous visitor id, a phone…). Meta hashes it
   before comparing, so it must be the SAME string on every event for the same person. */
export function metaExternalId(raw?: string | null): string | undefined {
  const v = String(raw ?? "").trim().toLowerCase();
  return EXTERNAL_ID.test(v) ? v : undefined;
}

/* A private/loopback/placeholder address is not a match signal, and "0.0.0.0" (what
   getClientIp() returns when no proxy header is usable) would only add a junk value. */
export function metaIp(raw?: string | null): string | undefined {
  let v = String(raw ?? "").trim();
  if (!v || v.length > 45) return undefined;
  if (v.startsWith("[") && v.endsWith("]")) v = v.slice(1, -1);
  const zone = v.indexOf("%");
  if (zone > -1) v = v.slice(0, zone);
  if (/^::ffff:/i.test(v)) v = v.slice(7);
  if (IPV4.test(v)) {
    if (/^0\./.test(v) || /^10\./.test(v) || /^127\./.test(v) || /^192\.168\./.test(v) || /^169\.254\./.test(v)) return undefined;
    const second = Number(v.split(".")[1]);
    if (/^172\./.test(v) && second >= 16 && second <= 31) return undefined;
    return v;
  }
  const lower = v.toLowerCase();
  if (!IPV6.test(lower)) return undefined;
  if (lower === "::1" || lower === "::" || lower.startsWith("fe80:") || /^f[cd][0-9a-f]{2}:/.test(lower)) return undefined;
  return lower;
}

export function metaFbp(raw?: string | null): string | undefined {
  const v = String(raw ?? "").trim();
  return FBP.test(v) ? v : undefined;
}

export function metaFbc(raw?: string | null): string | undefined {
  const v = String(raw ?? "").trim();
  return FBC.test(v) ? v : undefined;
}

/* Meta's documented shape for an fbc the site has to build itself:
   fb.1.<click timestamp in ms>.<fbclid>. Used when the click id is known but the
   pixel had not written _fbc yet (it loads after window load, so an ad click that
   lands and converts quickly often has no cookie at all). */
export function metaFbcFromClid(fbclid?: string | null, at: number = Date.now()): string | undefined {
  const clid = String(fbclid ?? "").trim();
  if (!/^[A-Za-z0-9_-]{4,512}$/.test(clid)) return undefined;
  return metaFbc(`fb.1.${Math.floor(at)}.${clid}`);
}

/* The browser pixel and the server must agree on external_id or Meta stores two
   profiles for one person. Both sides use this shape. */
export function metaVisitorId(raw?: string | null): string | undefined {
  return metaExternalId(raw);
}
