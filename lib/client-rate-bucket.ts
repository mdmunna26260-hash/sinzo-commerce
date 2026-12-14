/* One process-local token bucket per resolved client IP, shared across selected
   public traffic routes. This is an additional coarse guard, not a replacement
   for per-route, per-phone or upstream/distributed protection. */
const CAPACITY = 360;
const REFILL_PER_MS = 6 / 1000; // 360 requests per minute, after the initial burst
const MAX_CLIENTS = 20_000;
type Bucket = { tokens: number; updatedAt: number };
type State = { clients: Map<string, Bucket>; lastWarningAt: number };
const g = globalThis as typeof globalThis & { __clientTrafficBucket?: State };
const state = g.__clientTrafficBucket ?? (g.__clientTrafficBucket = { clients: new Map(), lastWarningAt: 0 });

export function consumeClientTraffic(ip: string, now = Date.now()): { allowed: boolean; retryAfter: number } {
  // Unknown clients would all share 0.0.0.0. Fail open rather than block an
  // entire store; per-route limits still apply and proxy setup must be fixed.
  if (!ip || ip === "0.0.0.0") return { allowed: true, retryAfter: 0 };
  let bucket = state.clients.get(ip);
  if (!bucket) {
    if (state.clients.size >= MAX_CLIENTS) {
      const oldest = state.clients.keys().next().value;
      if (oldest !== undefined) state.clients.delete(oldest);
    }
    bucket = { tokens: CAPACITY, updatedAt: now };
  } else {
    bucket.tokens = Math.min(CAPACITY, bucket.tokens + Math.max(0, now - bucket.updatedAt) * REFILL_PER_MS);
    bucket.updatedAt = Math.max(bucket.updatedAt, now);
    state.clients.delete(ip); // bounded LRU; high churn can evict existing buckets
  }
  state.clients.set(ip, bucket);
  if (bucket.tokens >= 1) {
    bucket.tokens -= 1;
    return { allowed: true, retryAfter: 0 };
  }
  if (!state.lastWarningAt || now - state.lastWarningAt >= 60_000) {
    state.lastWarningAt = now;
    console.warn("[client-traffic-bucket] shared public API budget exceeded; requests were throttled");
  }
  return { allowed: false, retryAfter: Math.max(1, Math.ceil((1 - bucket.tokens) / REFILL_PER_MS / 1000)) };
}
