/** Browser requests carrying ambient cookies must not originate from another site.
 * Requests without browser origin metadata remain compatible with server clients;
 * this is defense in depth, not a replacement for authentication or CSRF tokens. */
export function isSafeAdminRequest(req: Request): boolean {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method.toUpperCase())) return true;
  if (req.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try { return new URL(origin).origin === new URL(req.url).origin; } catch { return false; }
}
