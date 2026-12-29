# Ads Manager says more purchases than the website

"How do I know whether the duplicate comes from the thank-you page, /track, or somewhere else?"

## What this shop actually sends

One order produces **one** Meta Purchase, in two halves that share the same event id:

| Half | Where | Event id |
| --- | --- | --- |
| Browser pixel | `app/order/success/tracker.tsx` → `trackEvent("Purchase", …{ metaEventId })` | the **order code** (`ORD-1007`) |
| Server CAPI | `app/api/checkout/route.ts` → `sendOrderPurchase()` → `sendCapi({ eventId: order.code })` | the **order code** |

Meta collapses the two only when `event_name` **and** `event_id` are identical — they are, so
the pair counts as one purchase. `lib/meta-purchase-identity.ts` is what guarantees the browser
learns the same id the server used; when it cannot verify, it returns `null` and the pixel half is
skipped rather than guessed.

Nothing else sends Meta Purchase:

- `/track` (order tracking) sends no conversion events at all.
- Changing an order's status in admin sends none.
- `POST /api/track/event` deliberately refuses `Purchase` (`name !== "Purchase"`), so a browser
  cannot trigger a server-side purchase.
- `PurchaseTracker` is guarded by a `sessionStorage` key + the `eid` is stripped from the URL, so a
  refresh cannot refire it; even if it did, the identical event id is deduped by Meta.

`tests/checkout-capi.test.cjs` and `tests/meta-purchase-guard.test.cjs` pin all of that down.

## So where does the extra number come from?

Open **Admin → Tracking → Ads vs Site** (`/admin/tracking/reconcile`, 7/14/30/90 days). It compares
this database with what the server sent to Meta and names each gap. Then check the causes below in
order — each one is measurable, none of them is a guess.

### 1. Another site is sending to the same pixel (most common)

Both a VPS and a Vercel deployment can be live and both send Purchase to one dataset. Ads Manager
adds them up; each admin panel only lists its own orders.

- **Confirm:** the "Other deployment" card is non-zero (same DB), or in Events Manager open a
  Purchase → its `event_source_url` host is not the shop's domain. A `*.vercel.app` host here is the
  second deployment, not the live shop.
- **Fix:** give each shop its own pixel/dataset, or remove the Meta pixel credentials from the
  deployment that must not feed ads (Settings → Tracking → Meta).

### 2. A GTM Meta Purchase tag fires as well

The site already pushes a `Purchase` into the dataLayer for GTM. A GTM "Meta Pixel — Purchase" tag
that uses `event_id` (not `meta_event_id`) sends a second purchase with a different id, which Meta
cannot dedupe.

- **Confirm:** open the GTM container, find the Meta Purchase tag. If it exists, it is almost
  certainly the duplicate.
- **Fix:** delete the tag, or set its event id to the dataLayer's `meta_event_id` and make it respect
  `meta_purchase_suppressed`. Admin → Tracking explains this next to the GTM field.

### 3. A Meta Test Event Code is set

`sendCapi` attaches `test_event_code` to every event when one is configured, which routes events to
Test Events instead of the live dataset. This makes Ads Manager *lower*, but it also means the number
you are comparing is not the live one. The panel now warns when it is set.

- **Fix:** clear **Settings → Tracking → Meta → Test Event Code** once testing is done.

### 4. Test purchases and the "Send Test Event" button

`app/api/admin/tracking/test/route.ts` sends a real Purchase. Without a test event code it becomes a
permanent conversion with no order behind it.

- **Confirm:** the panel's "unmatched event ids" list — ids that match no order.
- **Fix:** always use a test code while clicking it, or accept them as intentional.

### 5. Localhost / preview checkouts (now blocked)

A checkout taken on `localhost` or on a Vercel *preview* deployment used to send a real Purchase.

- **Now:** `lib/meta-guard.ts` refuses those hosts on both halves (server `sendOrderPurchase`,
  browser `PurchaseTracker` via the server-computed `pixelBlocked`), logs each refusal as
  `skipped: non-production host …`, and the panel shows them under **Blocked (test host)**.
- Custom domains, public IPs and `*.vercel.app` **production** hosts are never blocked.

### 6. Legacy orders (before the shared id existed)

Older orders used the checkout `eid` on the pixel and the order code on the server, so Meta counted
two. They cannot be un-sent; they age out of the panel's range.

- **Confirm:** "Pixel-only ids (possible double count)" in the panel.

### 7. Not a bug: Meta's own arithmetic

- Meta attributes a purchase to the ad click/view it credits, in the ad account's time zone — set
  Ads Manager to **Asia/Dhaka** and compare day by day, not a single range total.
- A purchase that was later cancelled or returned stays counted forever.
- Orders created before CAPI was configured never reached Meta, which pushes the other way.

## What to send if it is still unexplained

From the panel, for the same date range as Ads Manager: **Orders here**, **Purchases sent to Meta**
(with `orphan` and `pixel-only` counts), **Blocked (test host)**, plus one event id from Events
Manager that the panel cannot name. Those four numbers decide which of the causes above it is.
