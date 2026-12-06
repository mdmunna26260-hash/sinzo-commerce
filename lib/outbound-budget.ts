/* Process-local safeguard for outbound integrations. This is NOT a firewall or a
   distributed rate limiter: every app instance has its own budget, and a restart
   resets it. Restrict egress and enforce limits at the edge as well. */
type Bucket = { hits: number[]; active: number; lastWarningAt?: number };
const buckets: Map<string, Bucket> = (globalThis as any).__outboundBudget || ((globalThis as any).__outboundBudget = new Map());
export type OutboundService = "meta" | "tiktok" | "steadfast-status" | "push";

export function acquireOutbound(service: OutboundService): (() => void) | null {
  const limits = service === "steadfast-status" ? { max: 120, concurrent: 6 }
    : service === "push" ? { max: 300, concurrent: 8 }
    : { max: 600, concurrent: 12 };
  const now = Date.now();
  const bucket = buckets.get(service) || { hits: [], active: 0 };
  bucket.hits = bucket.hits.filter((time) => now - time < 60_000);
  buckets.set(service, bucket);
  if (bucket.active >= limits.concurrent || bucket.hits.length >= limits.max) {
    if (!bucket.lastWarningAt || now - bucket.lastWarningAt >= 60_000) {
      bucket.lastWarningAt = now;
      console.warn(`[outbound-budget] ${service} is rate or concurrency limited; some sends may be skipped`);
    }
    return null;
  }
  bucket.hits.push(now);
  bucket.active++;
  let released = false;
  return () => { if (!released) { released = true; bucket.active = Math.max(0, bucket.active - 1); } };
}
