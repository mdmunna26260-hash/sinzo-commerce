/* ============ "is this really the shop?" ============
   Ads Manager counts every Purchase that reaches the pixel, including the ones sent while
   somebody tested a checkout on `localhost` or on a Vercel *preview* deployment. Those
   numbers are permanent and no order in the shop can explain them — it is the classic
   "ads shows more purchases than the website" gap, and the only cause of it that the server
   can detect by itself.

   So the rule is narrow on purpose: only hosts that cannot possibly be the live shop are
   blocked. A custom domain, a `*.vercel.app` PRODUCTION host and an IP on a real network all
   keep sending, because guessing wrong here would silently stop real conversions.

   Blocked:
     • localhost / 127.0.0.1 / [::1] / 0.0.0.0 / host.docker.internal / app (compose service)
     • *.local, *.localhost, *.internal, *.test, *.invalid, *.lan   (RFC-reserved, never live)
     • private ranges: 10.x, 127.x, 192.168.x, 169.254.x, 172.16-31.x
     • any host at all when Vercel says VERCEL_ENV=preview — a preview build must never be
       able to write a purchase into the live dataset
*/

export function normalizeHost(value?: string | null): string {
  const first = String(value || "").split(",")[0].trim().toLowerCase(); // x-forwarded-host lists
  if (!first) return "";
  const noScheme = first.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  const hostPort = noScheme.split("/")[0];
  if (hostPort.startsWith("[")) {
    const close = hostPort.indexOf("]");
    return close === -1 ? hostPort : hostPort.slice(0, close + 1); // [::1]
  }
  return hostPort.split(":")[0];
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1", "[::1]", "host.docker.internal", "app"]);

/** A dotted IPv4 literal only — "10.example.com" is a real domain, not a private address. */
function isPrivateIpv4(host: string): boolean {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
  const [a, b] = host.split(".").map(Number);
  if (a === 10 || a === 127) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

export function isLocalHost(host?: string | null): boolean {
  const h = normalizeHost(host);
  if (!h) return false;
  if (LOCAL_HOSTS.has(h)) return true;
  if (/\.(local|localhost|internal|test|invalid|lan)$/.test(h)) return true;
  return isPrivateIpv4(h);
}

export type MetaPixelBlockReason = "local-host" | "preview-deployment";

/** Why this request must not reach the Meta pixel, or null when it is a real visit. */
export function metaPixelBlockReason(input: { host?: string | null; vercelEnv?: string | null }): MetaPixelBlockReason | null {
  if (isLocalHost(input.host)) return "local-host";
  if (String(input.vercelEnv || "").trim().toLowerCase() === "preview") return "preview-deployment";
  return null;
}

/** Human text for the admin log — the reason and the host, never a credential. */
export function metaPixelBlockMessage(reason: MetaPixelBlockReason, host?: string | null): string {
  const h = normalizeHost(host) || "unknown host";
  return reason === "preview-deployment"
    ? `skipped: preview deployment (${h}) — Meta Purchase not sent`
    : `skipped: non-production host (${h}) — Meta Purchase not sent`;
}
