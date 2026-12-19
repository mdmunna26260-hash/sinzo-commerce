/** Browser requests carrying ambient cookies must not originate from another site.
 * Requests without browser origin metadata remain compatible with server clients;
 * this is defense in depth, not a replacement for authentication or CSRF tokens. */
function originOf(value: string | undefined, originHeader = false): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) return null;
    // Origin is a serialized origin, not a URL with a path, query, or fragment.
    if (originHeader && (url.pathname !== "/" || url.search || url.hash)) return null;
    return url.origin;
  } catch { return null; }
}

function allowedOrigins(req: Request): Set<string> {
  const origins = new Set<string>();
  const add = (value: string | undefined) => {
    const origin = originOf(value);
    if (origin) origins.add(origin);
  };
  add(req.url);
  // Explicit, server-configured origins are needed when a reverse proxy causes
  // Request.url to contain an internal hostname. Never trust forwarded headers.
  if (process.env.NODE_ENV === "production") add("https://sinzooffcial.com");
  add(process.env.NEXT_PUBLIC_SITE_URL);
  for (const entry of (process.env.ADMIN_ALLOWED_ORIGINS || "").split(",")) add(entry.trim());
  // Vercel supplies the exact deployment hostname as a system environment value.
  const vercelHost = process.env.VERCEL_URL;
  if (vercelHost && /^[a-z0-9.-]+(?::\d+)?$/i.test(vercelHost)) add(`https://${vercelHost}`);
  return origins;
}

export function isSafeAdminRequest(req: Request): boolean {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method.toUpperCase())) return true;
  if (req.headers.get("sec-fetch-site") === "cross-site") return false;
  const rawOrigin = req.headers.get("origin");
  if (!rawOrigin) return true;
  const origin = originOf(rawOrigin, true);
  return !!origin && allowedOrigins(req).has(origin);
}
