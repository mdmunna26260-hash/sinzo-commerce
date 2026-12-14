# Meta Purchase delivery

This store treats **an accepted order** as a Purchase, including COD and unverified
manual payment. It does not mean money has been received. This is the selected
business rule; it is different from payment-confirmed tracking.

For new orders, checkout awaits an attempt through the existing Meta CAPI sender
using the verified order code as the Meta event ID and order_id. The thank-you
pixel uses that same code. TikTok retains the earlier checkout event ID. Browser
tracking requests no longer create a second Meta Purchase; they still forward the
other funnel events and retain TikTok's existing behavior. For orders created before
this change, the thank-you pixel keeps its existing ID, and checkout retries do not
backfill those orders under a new Meta ID. Checkout already captures fbp/fbc into the
order's attribution; these are used for the immediate server-side attempt. The
Purchase event source URL drops query strings and fragments, which can contain
recovery tokens or other customer information.

`MetaPurchaseDelivery` uses a per-order atomic lease, separate from the old shared
Meta/TikTok flag. Meta must return `events_received: 1` before a send is marked
successful. A failed/not-configured/rate-limited attempt is released and a repeated
checkout request with the same capture key can try it again; a stale lease expires
in two minutes. Concurrent retries do not both acquire the lease. **There is no
background worker or automatic retry.** An interruption before the delivery row is
created, no checkout retry, or a persistent Meta/configuration failure can still
lose server events. A timeout after Meta accepted an event is ambiguous; retrying
with the same ID relies on Meta deduplication and cannot guarantee exactly-once
network delivery. Monitor `[meta-purchase]` and tracking events; no token should be
logged. Browser blocking, mismatched configuration, multiple datasets, actual
provider responses and live deduplication require separate verification.

## Deployment

The new table must exist **before** deploying. The additive PostgreSQL table DDL
is in `scripts/ensure-db.js`; the Prisma schemas also declare it. A failed or
skipped schema step can prevent Meta dispatch while checkout still accepts orders,
and the success page falls back to the old pixel event ID. Check build/startup
logs and verify schema separately on the actual target before rollout; do not reset,
force-push or replace a production database. Rollback may leave the unused table.
Use a backup and the project's normal migration review process. Local SQLite needs
its corresponding schema provisioned separately in an isolated test environment.

Credentials retain the existing settings/`META_PIXEL_ID` and `META_ACCESS_TOKEN`
mechanism. Do not print or commit their values. First verify the real deployment's
pixel and server dataset match, then place an authorized test order in a dedicated
staging setup with a test event code. In Meta Test Events verify the Browser + Server
copies, identical ID and order value, `events_received: 1`, and retry behavior. The
local tests use mock Meta responses and cannot verify live CAPI or Meta attribution.
