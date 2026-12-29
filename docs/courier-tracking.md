# Steadfast → website: parcel status and trail

The order tracking page answers one question — *where is my parcel?* — from the courier's own
data, and the admin panel sees the same answer.

## What the courier actually provides

| Endpoint | Answer |
| --- | --- |
| `GET /status_by_cid/{consignment_id}` | one word: `in_transit`, `delivered`, … |
| `GET /status_by_invoice/{invoice}` | the same one word, looked up by **our order code** |
| `GET /status_by_trackingcode/{code}` | the same one word, by the printed tracking code |
| `GET /trackings_by_invoice/{invoice}` | **the trail**: every milestone, with `text` and `created_at` |
| `GET /status_with_return_status_by_cid/{id}` | a returning parcel: `…_return_processing` → `…_rider_assigned` → `…_return_received` |

Our invoice number is the order code (`ORD-1007`), so the invoice lookups work even for a parcel
that was booked by hand in the Steadfast dashboard and therefore has no consignment ID here.

Before this change the shop only called the single-word endpoints, which is why
`/track` could show "In Transit" and an empty timeline at the same time.

## How it is wired

- `lib/steadfast.ts` — the client. `courierGet()` is the one place credentials, the outbound
  budget, the timeout and JSON parsing live. `mapSteadfastStatus()` maps every documented status
  (including the four `*_approval_pending` states and the return journey) to a customer label;
  `courierPhase()` maps it to a position on the four-step rail. `readLiveStatus()` reads a trail
  out of any payload shape and copies **only** status text, timestamps and place names.
- `lib/courier-tracking.ts` — the only module that decides what a status *means*:
  - `liveForOrder()` asks for the status word, then the trail by invoice, keeps a 60-second
    in-process cache per order, and falls back to the snapshot stored on the order.
  - `syncOrderCourier()` writes the answer back: `delivered`/`partial_delivered` →
    `updateOrder(... DELIVERED, PAID)` (atomic stock deduction); `…_return_received` →
    `updateOrder(... RETURNED)` (stock restored); anything else is stored as `courierStatus`.
  - `syncOpenCourierOrders()` is the batch: 10 parcels per run, rotating with a cursor in
    `Setting[security.courier-sync.cursor]`, this deployment's channel only, and a courier
    failure is counted instead of aborting the batch.
- `GET /api/track/courier` — the storefront. Live status + trail + `phase`, or the last stored
  snapshot with `source: "stored"` (never presented as live).
- `app/api/admin/orders/[id]/courier` (GET) — one order, same lib.
- `POST /api/admin/courier-sync` — "🔄 Sync courier" on the orders list.
- `GET /api/cron/courier-sync` — scheduler entry point.

## No database migration

The snapshot is stored inside the existing `Order.courierTracking` JSON under the `szLive` key,
next to the raw booking payload (`tracking_code` stays where the admin panel reads it). A tracking
page must never be the reason a deploy cannot boot, and production databases here are not migrated
automatically.

## Turning the schedule on (VPS)

**Yes — this needs one piece on the server.** Without it the storefront still shows live status on
every `/track` visit, but nothing writes it back automatically: the stored status, the customer
emails, the courier report, and the DELIVERED/RETURNED stock movement all wait for someone to press
a button in the admin panel.

Pick one. For the Docker/Dokploy stack, A is the intended one.

```bash
# A) the compose service (same image, one extra loopback container)
#    .env must contain CRON_SECRET (32+ chars), e.g. CRON_SECRET=$(openssl rand -hex 32)
docker compose --profile courier up -d --build
docker compose --profile courier logs -f courier     # expect "Courier sync: checked=…, changed=…"

# B) a worker on the host, only where the app port is reachable from the host
npm run courier:worker                 # every 10 minutes; COURIER_SYNC_MINUTES overrides

# C) one pass from system cron
*/10 * * * * cd /app && npm run courier:sync >> /var/log/sinzo-courier.log 2>&1

# D) any scheduler that can send a bearer token
curl -H "Authorization: Bearer $CRON_SECRET" http://127.0.0.1:3000/api/cron/courier-sync
```

The compose `app` service publishes **no host port** (Traefik fronts it), so B/C/D only work if the
port is reachable where you run them. Inside the Docker network the worker uses
`COURIER_SYNC_API_URL=http://app:3000/api/cron/courier-sync`, which the compose service already
sets.

Ad-hoc, without adding a container:

```bash
docker compose exec app node scripts/courier-worker.js --once
```

`CRON_SECRET` must be at least 32 characters and not a placeholder; the endpoint fails closed
otherwise. The same secret is used by the abandoned-cart recovery worker.

Without any scheduler the site still shows live status (every `/track` read asks the courier), but
the stored status — and with it the order emails, the courier report and the automatic
DELIVERED/RETURNED stock movement — only updates when an admin presses a refresh button.

## Verification

- `node --test tests/courier-tracking.test.cjs` — 11 tests: every documented status, all trail
  payload shapes, no customer data in the output, merge of status + trail, stored fallback, the
  DELIVERED/RETURNED writes going through `updateOrder`, one email per real transition, cursor
  rotation, and the cron/admin auth split.
- `node --test tests/steadfast-accounts.test.cjs` — the three-account rules still hold, and the
  cache key carries the account so Account 1's answer can never be served for Account 3.
- Real courier delivery cannot be proven from the build sandbox (Steadfast is unreachable there).
  On the server: open an order that has a consignment, press **Refresh courier status**, and check
  that the trail appears and that `Admin → Logs` has no courier error.
