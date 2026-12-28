import crypto from "node:crypto";

/* Shared gate for every cron/scheduler entry point.
   A scheduler authenticates with `Authorization: Bearer <CRON_SECRET>`; the secret is read
   from the runtime environment only (never a URL, never a query token, never a build arg).
   Too-short or obviously placeholder secrets fail closed, so an unset CRON_SECRET can never
   open a state-changing endpoint to the public. */
export function isCronRequest(req: Request): boolean {
  const secret = process.env.CRON_SECRET || "";
  if (secret.length < 32 || /change.?me|your.?secret|placeholder/i.test(secret)) return false;
  const token = /^Bearer ([^\s]+)$/i.exec(req.headers.get("authorization") || "")?.[1];
  if (!token || token.length > 512) return false;
  const digest = (s: string) => new TextEncoder().encode(crypto.createHash("sha256").update(s).digest("hex"));
  return crypto.timingSafeEqual(digest(token), digest(secret));
}
