# Outbound and request-rate safeguards

These are application-level safeguards, not proof of the cause of any VPS incident and
not a replacement for a provider firewall, WAF, DDoS mitigation, or compromise investigation.

## Limits in this change

* Browser tracking events: 300 requests per IP per minute (previously 900). Excess events
  receive `{ok:true, throttled:true}` and are not forwarded. Bangladesh carrier NAT means
  many shoppers can share one IP: review throttling and adjust with real traffic data.
* Courier tracking: 30 requests per IP per minute (previously 60); search: 160 per IP per
  minute (previously 240). The checkout order and autosave caps are deliberately unchanged
  to avoid locking out customers sharing an IP. Existing per-phone checkout limits remain.
* Meta and TikTok: 600 attempts/minute and 12 concurrent requests **per service per app
  instance**, shared by checkout and browser-event senders. Steadfast status: 120/minute,
  6 concurrent per instance. These are attempted-send limits; limits on one service do not
  consume another's budget. A blocked server-side tracking send can lose a conversion:
  there is no durable retry queue. Watch `[outbound-budget]` warnings and tracking results.
* Web push: validate destinations at registration and again at send time, use at most 8
  parallel sends, with a 300/minute instance budget. The admin broadcast result reports
  rate-limited sends as failed/not sent. There is **no automatic queue or safe bulk retry**;
  blindly resending a campaign can duplicate previously sent notifications. Unrecognized
  push services will be rejected until reviewed and explicitly supported.
* Invalid media variant paths now return 404 without reading and serving the original image;
  common legacy URLs (including w80/w160) and canonical versioned widths still work.

Each limiter is process-local and resets on restart. Multiple processes/replicas each get
separate budgets, and a process restart clears counters. Direct network access by other
processes, packets bypassing the application, mail, courier booking, other integrations and
legitimate HTTP response bytes are not universally capped here. Severe traffic can saturate
the connection before Node sees a request. These changes do not guarantee attack prevention
or resolve an already-compromised VPS.

## Deployment and incident response

1. Preserve a provider snapshot and logs and request incident time, packets/second, protocol,
   source/destination and port from the provider. Investigate unexpected processes, containers,
   cron jobs, login history and destinations before returning the server to public access.
2. Use an upstream WAF/DDoS provider and provider-enforced egress controls; allow legitimate
   DNS, mail relay, payment and approved integrations as needed. Avoid exposing databases or
   management interfaces; retain administrator access when changing firewall rules.
3. The Traefik labels in `docker-compose.yml` only define a middleware: a Dokploy router must
   explicitly attach it. Verify actual router, trusted proxies and rules before enabling it.
   If the CDN address rather than client IP is used, a per-IP rule may block all customers.
   Never trust user-supplied forwarding headers; only trust CDN headers if direct origin access
   is blocked and the proxy strips/overwrites them. Configure `TRUSTED_PROXY_HOPS` or
   `TRUST_CLOUDFLARE` only after verifying the deployed proxy topology.
4. Alert on outbound connection counts/rates, destinations, process identity, WAF 429s and
   `[outbound-budget]` warnings. Monitor checkout failures and lost conversion events, not
   only resource usage. For multiple instances, use a shared limiter or provider-level policy.
5. Review vulnerable dependencies and patch them separately after compatibility testing.
   No live VPS settings are changed by this repository patch alone; deployment and real
   provider/browser tests are required. Do not disclose passwords, tokens, customer data,
   private keys or unredacted logs in tickets or chat.

## Shared client traffic bucket

Search, browser tracking events and courier tracking additionally share one token
bucket per resolved IP per application process. Capacity is 360 requests, refilling
at 6 requests/second (360/minute). This is a token bucket, not a strict sliding
window: a full bucket can allow up to roughly 720 requests in its first minute,
including the initial 360 burst. Existing individual route limits still apply. On
exhaustion search and courier return 429 with Retry-After; browser analytics returns
200 with `throttled: true` and is not forwarded, so conversion events can be lost.

Checkout, checkout autosave, admin, login, HTML, media, and all other routes are not
covered by this shared bucket; their existing safeguards remain unchanged. This
avoids letting analytics drain the same bucket as checkout, but is not a site-wide
limit. Many real shoppers may share one carrier IP, so tune using traffic data and
monitor `[client-traffic-bucket]` warnings without logging customer IPs. An unknown
IP skips this shared bucket to avoid blocking everyone at once; existing per-route
limits still apply. Proxy configuration must be verified and direct untrusted access
blocked, or IP headers may be spoofed. There is no visitor identity guarantee.

Buckets live in process memory, reset on restart and differ per process, Vercel
function/instance, or VPS replica; 20,000 least-recently-used clients are retained,
and high churn can evict a still-active bucket. Use a shared atomic store or a
properly configured WAF/edge rate limiter for dependable cross-instance protection.
Neither this nor the existing route limits protects against all DDoS traffic.
