# SINZO — audit fix log (2026-09-15)

Repo: `mdmunna26260-hash/sinzo-commerce` @ `f980950` (prod). Branch: `fix/audit-2026-09-15`.
Everything below was reproduced and re-verified against a real running instance in the sandbox
(SQLite dev DB seeded with the same data quirks production has: UPPERCASE titles with trailing
spaces, a misspelled category slug, an empty category, a wrong `whatsapp` format).

## 1 · Storefront search was broken on production only

**Root cause.** Prisma `contains` → `LIKE`. On PostgreSQL (Neon/prod) `LIKE` is
**case-sensitive**; on SQLite (dev) it is case-insensitive. Product titles are stored UPPERCASE,
so every lowercase query missed. On top of that the whole query was matched as ONE literal
string, so typing a product's full name (`white shirt`) matched nothing.

That is why nobody saw it in dev. `app/api/admin/global-search/route.ts` had the opposite
problem: it used `mode: "insensitive"` unconditionally, which Prisma **rejects on SQLite**
(`Unknown field 'mode'` → that admin search crashes in dev).

**Fix.** New `lib/search.ts`:
- `supportsInsensitive()` — true only when `DATABASE_URL` is `postgres…`
- `ci(value)` — `{ contains, mode: "insensitive" }` on Postgres, plain `contains` on SQLite
- `terms(q)` — strips punctuation, splits on whitespace, drops <2-char noise, caps at 6 terms
- `productSearchWhere(q, fields)` — **AND over terms**, each term OR'ed across
  title/tags/sku/shortDesc/description/category
- `clean(s)` — collapses the DB's trailing/double whitespace

Applied to: `/api/search`, `/products?q=` (storefront), admin product picker, admin color-groups,
admin global-search. `/api/search` additionally: clamps `q` to 80 chars, and when nothing matches
it returns the popular rail with `noResults: true` so the search sheet never dead-ends.

**Verified.** `beige`, `black`, `beige color`, `lather jacket`, `leather` now resolve;
unknown/garbage terms return no rows instead of the whole catalogue.

## 2 · Category menu link opened an empty page

`/products?category=leather-jacket` rendered **0 products** while the jacket existed, and any
**unknown** `?category=` value was silently ignored → it showed ALL products (so a typo'd link
looked like a bug and every `?category=` URL in the sitemap was a duplicate of `/products`).

**Fix.** `resolveCategorySlug()` + `CATEGORY_ALIASES` in `lib/search.ts` resolve both directions
(`straight-fit ⇄ stright-fit`, `leather-jacket ⇄ lather-jacket`, `flame ⇄ falme`, `wide-leg ⇄
wide-leg-t-shirt`), so renaming a category in admin **never breaks an existing link** — including
the ones already printed in Facebook ads. Unresolvable slugs now produce the real empty state
("Nothing here yet" / "No such category") instead of an unfiltered catalogue. Pills always show a
count (`(0)` when a category is empty — previously an empty category rendered with no count at
all, which is how the mismatch hid itself).

## 3 · Catalogue data repair — `scripts/fix-prod-catalog.js` (new)

Dry run by default, idempotent, prints the whole plan before writing anything:
trims whitespace in title/shortDesc/description/tags, fixes category slug+label spellings,
corrects `LATHER→LEATHER` / `FALME→FLAME` in titles (slugs only with `--slugs`, so ad links don't
break), assigns products to their own empty category, fills the empty `/collections/sale` from
`comparePrice`, clears `store.instagram` when it holds a facebook.com URL, and sets a homepage meta
title when it's blank.

```
node scripts/fix-prod-catalog.js            # read-only report  ← run this first
node scripts/fix-prod-catalog.js --apply    # write
```
Step 4 requires **every** word of the category name to match, so "Leather Jacket" matches
"LEATHER JACKET" but not "Tan Leather Tote" (verified — an earlier version of the heuristic did
misfile that bag; fixed and re-run).

## 4 · Admin session token was being put in a URL

`tokenFromRequest()` accepted `?t=<token>`, and the storefront header built
`/admin/dashboard?t=<token>` for logged-in admins. A token in a URL is a token in browser
history, nginx access logs and `Referer` headers.

**Fix.** `lib/auth.ts`: the `?t=` path (and handing the JWT to JS in the login response) is now
**off in production** — the httpOnly `sz_session` cookie is the only production path. Opt back in
with `AUTH_URL_TOKEN=1` for embedded previews. The header no longer appends the token to the link.

**Also fixed (worse than it looked):** `SESSION_SECRET` fell back to the literal
`"dev-secret-change-me"` from a **public** repo (`sinzo` was public on GitHub). Anyone reading the
source could mint a `SUPER_ADMIN` token. Now: in production a missing/default secret is refused and
replaced with a per-boot random secret + a loud error log, so nobody can forge; dev keeps a stable
default. **Set `SESSION_SECRET` in Dokploy → Environment** (otherwise every deploy logs the admin
out).

## 5 · Public order tracking was an enumeration key

`GET /api/track/courier?code=…` accepted an order code (`ORD-1001`, `ORD-1002`… — sequential and
therefore guessable) with **no second factor** and returned the order's items, area and status. A
bare phone number also returned everything. It additionally loaded the last **500 orders** and
`JSON.parse`d each row *per request*.

**Fix.** `ORD-…` codes are honoured only together with the order's mobile number (same rule as
`POST /api/track/order`); a phone-only lookup returns **status only** (no item list) and says so;
consignment/tracking IDs stay single-field (long, courier-issued, already on the parcel); lookups
are now indexed `where` clauses instead of a 500-row scan; per-IP limit 30/min → 15/min; error text
is English and generic. `app/track/client.tsx` gained the mobile-number field the API now wants,
plus honest copy — it previously promised "Tracking number, Consignment ID, Order code ba Phone
number — jekono ekta dilei cholbe" (either one is enough), which was not true of the server.

> **Update 2026-09-16 — see §11:** the owner asked to see *what was ordered* from a phone-number lookup,
> so the phone-only path now returns items again, bounded by a per-number throttle and by never
> returning name/address/notes. The rest of §5 (no code-only lookup, indexed queries) still stands.

## 6 · Cache headers: storefront was uncachable, everywhere

`next.config.mjs` set `private, no-store, must-revalidate` on **all** HTML (the comment explains
why: a deploy that renames `/_next/static/*` chunks leaves visitors on stale HTML). The trade was
too blunt — every page view on a single VPS re-rendered.

**Fix.** Storefront (`/`, `/products`, `/products/*`, `/collections/*`) →
`public, max-age=0, s-maxage=60, stale-while-revalidate=300, must-revalidate`. `max-age=0` keeps
the **browser** revalidating (so the stale-chunk crash they were guarding against still can't
happen), while a CDN/proxy can serve for 60s and refresh in the background. `/cart`, `/checkout`,
`/account`, `/login`, `/admin*`, `/api/*` stay `private, no-store`.

Verified: `Content-Security-Policy-Report-Only`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`
sent; `Strict-Transport-Security` gains `; preload` in production; `www.` → apex `308` redirect
added (both hosts previously served identical content, splitting cookies and PageRank).

> ⚠️ `s-maxage` only pays off once a shared cache is in front (Cloudflare in front of Dokploy is
> the 10-minute version). Nothing here makes the site slower — it just stops forbidding caching.
> `/api/media/*` keeps the 1-year `immutable` header the route itself sets (deliberately NOT
> overridden in config, which would have downgraded it to 30 days).

## 7 · SEO / social

- **Canonical**: none existed anywhere in the codebase. Added on `/`, every PDP, every collection.
- **metadataBase**: only set when `NEXT_PUBLIC_SITE_URL` existed; if unset, every absolute
  og:url/og:image silently disappeared. Now falls back to `https://sinzooffcial.com`.
- **PDP `generateMetadata`**: rewrote — `clean()`ed title (was `"LATHER JACKET "` → a double space
  in the browser tab), real 155-char description instead of a raw slice with leading `\n`,
  `og:type/url/site_name/locale`, and the **w1200 share image** instead of the full-resolution
  original (Facebook cropped it; mobile users downloaded ~1 MB).
- **Structured data**: `/` had zero JSON-LD → added `Organization` + `WebSite` with
  `SearchAction` (sitelinks search box). PDP `Product` now emits `PreOrder` availability (was
  `OutOfStock` for pre-order items, which is what Google then showed), `priceSpecification` with
  `previousPrice` (strike-through now reaches rich results), `priceValidUntil`,
  `availabilityStarts` for pre-orders, `shippingDetails` and a 7-day `hasMerchantReturnPolicy`.
- **sitemap**: stopped publishing `/products?category=…` (duplicates of `/products`, and every
  unknown slug returned the full catalogue — i.e. free duplicate pages); collections got
  `changeFrequency`, `/track` too.

## 8 · Cart & checkout rendered the literal word "Loading…"

`/cart` and `/checkout` are client-mounted (cart lives in `localStorage`), so the server HTML said
`Loading…` and that was the entire page for no-JS/failed-Hydration visitors. Replaced with a real
skeleton (rows + thumb placeholders using the existing `.sk-img`/`.sk-line` classes) plus an
`sr-only` "Loading your cart…".

## 9 · Small but visible

- **`/collections/sale`** promised "Winter Sale — Up to 30% off selected styles" over an **empty
  grid**; it now renders an empty state that links to `/products?onsale=1`, and has real metadata.
- **WhatsApp/tel links**: `store.whatsapp` is `01576450711`; wa.me needs
  `8801576450711`, so every WhatsApp button opened an "invalid number" screen. New
  `waLink()`/`telLink()` in `lib/phone.ts` normalise (same rule the admin order screen already
  used). Verified: renders `wa.me/8801576450711` and `tel:+8801576450711`.
- **`favicon.ico` was a 404** that returned 19 KB of HTML on every visit → generated a real
  multi-size `favicon.ico` + `favicon-32.png` from `icon-512.png` and linked them.
- **Announcement bar** duplicated its text 4× into the DOM/screen-reader and Google's index (it's
  a CSS marquee). Track is now `aria-hidden` with one `sr-only` copy.
- **Login form**: inputs had no `name`/`autoComplete` → password managers couldn't save; added
  `tel`/`current-password`/`new-password` + label↔input `htmlFor`. The customer fallback cookie is
  now `Secure` over https.
- **`/products` was completely broken in dev** (`Unknown field 'preorder' for select statement on
  model 'Product'`) because `prisma/schema.prisma` had drifted from `schema.prod.prisma`
  (`preorder`, `preorderDate`, `soldMode`, `stockDeducted`). Dev schema synced — this also means
  `npm run dev` + `db:push` works again.
- **Admin write hygiene**: product create now `clean()`s title/shortDesc/description, so trailing
  spaces can't come back through the UI.
- **`/api/track/event`**: no size cap, no rate limit, any event name was written to the DB (a 1 MB
  POST returned 200). Now 16 KB cap → `413`, 120/min per IP, allowlisted event names, and throttled
  calls still answer 200 so a blocked analytics ping can't surface as a console error.
- **Banglish UI strings** ("Bhul password", "Track kora jacche na", "…jekono ekta dilei cholbe")
  replaced with English on customer-facing surfaces. Admin-only strings left alone.

## 9b · Customer login leaked which phone numbers have accounts (found while reviewing source)

`POST /api/auth/login` answered **"Account pay nai — age register korun"** for a number with no
account and **"Bhul password"** for a wrong password — a free oracle over Bangladesh's mobile-number
space (knowing who has an account at a clothing store is itself sensitive, and it names targets for
credential stuffing). The missing-account path also skipped `bcrypt.compare`, so it answered ~100×
faster (timing oracle). Verified fixed: both cases now return the identical
`Invalid phone number or password`, 101 ms vs 106 ms.

**Fix** — the pattern `app/api/admin/login/route.ts` already used: always run a bcrypt compare
(against a dummy hash when there is no account) + one generic message, plus a per-account throttle
(8/15 min) on top of the existing 10/10 min per-IP one. `/api/admin/login` was already correct and
was left as is — it also has no user-enumeration leak.

## 10 · `scripts/smoke.js` now guards all of this

Added regression checks that each failed before the fix (34 checks, 0 failures against a
`next build` + `next start` instance seeded with the same data quirks production has): lowercase + multi-word search, unknown
category must show the empty state, PDP canonical, no double space in `<title>`, no raw `undefined`,
Product JSON-LD present, **`ORD-` code refused without a phone number**, working with one, oversized
analytics payload → 413, media traversal blocked, CSP + nosniff headers sent. Run against any
instance with `BASE_URL=… npm test`.

## 11 · Tracking now lists the ordered items (and resolves a phone number)

Asked for by the owner: "order track — phone number, order id use kore dekha jabe and ki item
order korache seta o dekhha jabe."

**API.** `GET /api/track/courier` previously selected `items: { title, qty }` only, so the panel
could not show size/colour, unit price, line total, thumbnail, payment state or the money split.
The `select` is now `title, variant, image, price, qty, preorder, preorderDate` plus
`subtotal, discount, deliveryFee, total, paymentMethod, paymentStatus` on both the code+phone path
and a new phone-only path. `POST /api/track/order` got the same item/money fields so the two
endpoints cannot drift apart. The order-status label map and the tone rule were duplicated inline;
they are now `ORDER_LABEL` / `orderTone()` at module scope, used by both paths.

**Phone-only lookup** returns the newest order on that number with its items, and `otherOrders`
(the up-to-5 older codes with date + status) so the customer can tap into an older parcel. It is
throttled per number (6 lookups / 10 min) on top of the per-IP 15/min, and the row it builds never
includes `name`, `address`, `notes` or the phone itself. Measured: 7th lookup for the same number →
`429 Too many lookups for that number.`

**UI.** `app/track/client.tsx`: item rows (38×48 thumb through `imgSrc()` so the mobile variant is
used, title · variant, `Qty n · ৳x each`, right-aligned line total, pre-order date when set), a
totals block (subtotal / discount / delivery with inside-vs-outside Dhaka wording / bold total) and
a payment line mapped through `LABEL`/`PAY` ("Cash on Delivery · not paid yet"), plus the
`otherOrders` chips. Money uses the same `৳` + `en-IN` grouping as the account panel so a figure
never reads differently in two places. Field copy and placeholder now say a bare mobile number is
enough, because it is.

Verified against the running dev server with real rows in `prisma/dev.db`:
`ORD-1008+01812345678`, `01812345678` (6 orders → newest + 5 `otherOrders`), `01712345678`
(single delivered order, `paymentStatus: PAID`), wrong phone for `ORD-1008` → generic miss, no
phone → `{needPhone:true}`, `tsc --noEmit` clean, `/track` 200 and the compiled client chunk
contains the new markup. `next lint` is not usable here — the repo has no ESLint config, so
running it drops into an interactive setup prompt.

## 11b · `scripts/set-admin-password.js` (new) — because the seed cannot rotate a password

`prisma/seed.js` upserts the admin with `update: {}`, so re-seeding leaves an existing password
untouched — the standard way an owner ends up locked out of `/admin` after a redeploy. New script
`node scripts/set-admin-password.js '<pass>'` (also `npm run admin:passwd -- '<pass>'`) hashes with
bcrypt(10) exactly as the login route expects, refuses anything under 10 chars, creates the row if
it is missing, echoes no password, and re-`compare()`s the stored hash to prove login will work.
It reads `.env.local`/`.env` when `DATABASE_URL` is absent from the shell. It matches users the same
way `/api/admin/login` does — exact email, then a case-insensitive pass over active admins — because
the first version of this script used `findUnique` on a lower-cased email, missed the row stored as
`Sinzo.bd@gmail.com`, and quietly created a **second** SUPER_ADMIN instead of updating the first.
That fallback and a cleanup of the stray row are in. End-to-end: old pass 200 → set new → new 200 /
old 401 → restore → 200.

## 12 · iPhone: a product needed two taps, and the rails would not swipe (2026-09-22)

Reported from the owner's own phone: "home page ba product page ba you may also like section theke
product e click korle page open hoy na, 2 bar korte hoy" and "mobile e product swipe korle change
hoy na". Both were reproductions on a real device, so this entry is written to be read next time a
touch gesture misbehaves — each cause below is a *class* of bug, not a one-off.

**Why one tap did nothing (three causes, all removed).**

1. **Hover styling on a touch screen.** iOS honours the *first* tap on an element that has
   something to show on `:hover` — the tap becomes the hover and no `click` is synthesized, so the
   second tap is the one that navigates. Every hover rule in `globals.css` whose effect moves or
   repaints the thing under the finger (product card image zoom, collection tiles, `.qadd` circle,
   `.pdp-add`, review stars, blog images, …) is now inside `@media (hover: hover)`. Desktop is
   untouched; a phone keeps the plain, always-visible design.
2. **Double-tap zoom.** The viewport allows zooming (`maximumScale: 5`), so two quick taps can be
   read as a zoom instead of two clicks. Tappable elements now carry `touch-action: manipulation`
   — pan and pinch still work, double-tap-to-zoom is off. Card images also refuse the native image
   drag (`-webkit-user-drag: none`), which can eat the click the same way.
3. **Entrance animations were moving the tap target.** `.reveal` (JS/IntersectionObserver) and
   `.sdr` (scroll-driven `view()`) both slide their block up 16–18px while it enters the viewport
   — exactly when a shopper scrolls a row of products in and taps the first card. WebKit drops the
   click when the element under the finger has moved, so on touch devices both keep the fade and
   drop the movement (`@media (hover: none)`, §J2).

Also fixed while in there: `app/products/shop-layout.tsx` added its `document` click listener
without the capture flag but removed it with `capture: true` — the listener was never detached, so
one stale handler per visit to `/products` kept dimming (`pointer-events: none`) a grid that was
not updating.

**Why the swipe did nothing.** The rails relied on native horizontal scrolling with
`scroll-snap-type: x mandatory` and `touch-action: pan-x pan-y`, i.e. both axes left to the
browser. On a phone the first few pixels decide the axis: a slightly diagonal thumb swipe is read
as a page scroll and the rail never moves, and when the browser does take the rail, mandatory snap
can bounce it back to the page it started on. Now the horizontal axis is ours:
`components/swipe-rail.ts` (new, shared by the home rails and the PDP "related products" rail)
drives `scrollLeft` 1:1 with the finger, locks the axis after 6px, advances a page on 18% travel
or a 0.35px/ms flick, springs back otherwise, and swallows the click that follows a drag.
`touch-action: pan-y` in CSS keeps the vertical axis native, so the page still scrolls normally.
The repeated gesture machine is the one already proven in `card-gallery.tsx`; the decision itself
(`railTarget`) is pure and unit-tested. `card-gallery.tsx` also learned to swallow a click only
after a *horizontal* drag past 12px, so tap wobble can no longer cancel a tap.

**Verified.** `tsc --noEmit` clean · production `next build` exit 0 · smoke suite 59/0 against the
dev server · `railTarget` 16/16 (`scripts/_sandbox/rail-test.mjs`) · served CSS re-checked for
every gated hover rule, the `pan-y` rails and the touch reveal override
(`scripts/_sandbox/css-audit.mjs`) · home, `/products` and a PDP all 200 with the rails, related
carousel and 18 product cards rendering. What a sandbox cannot prove is the iPhone itself: the
gesture/hover heuristics above only exist in WebKit on a touch screen.

## 13 · Photo pagination dots under the image (home · products · PDP) + progress bar off on mobile (2026-09-22)

Owner's reference (a PacSun-style card): one dot per product **photo**, placed **under** the image,
the current one bigger and dark, the rest small and light, updating as you swipe. Minimal, no
animation beyond a short colour/size transition.

- **Cards (home rails, `/products` grid, "you may also like")** — the dots used to be painted on
  top of the photo (5px white / 14px white pill, `.cg-dots`). `.pcard-img` clips its content
  (`overflow: hidden` — the sliding track needs it), so the row cannot live inside the gallery
  either: new `components/card-media.tsx` owns the media block, `CardGallery` reports its index up
  (`onIndexChange`) and the wrapper draws `.pcard-dots`. The row is absolutely positioned inside the
  14px `.pcard-info` already leaves above the title, so a card with several photos is exactly as
  tall as its single-photo neighbours and grid rows never go ragged.
- **PDP (mobile)** — `.mgal-dots` also floated over the photo (7px / 20px dark pill). It is now a
  normal row between the image and the thumbnail strip with the same sizes as the card dots
  (6px / 9px), and its hit area is trimmed from ±19px to ±13px so it can overlap neither the photo
  above nor the thumbnails below. One photo renders no dots (the counter chip covers that case).
- **Related rail** now receives the product's whole photo list (6-photo cap, same as the grid)
  instead of only the cover, so its cards can carry dots and the drag gallery too.
- **Rail dots** (`.crs-dots`) keep their job but adopt the same language — the active page is a
  bigger dark dot instead of an 18px pill, the inactive ones are lighter.
- **Dark theme** — the dots now sit on the page background, so the old "dark dots for the light
  image mat" override is inverted: inactive dots flip to `rgba(255,255,255,.26)`, the active one
  stays `var(--text)` (light in dark mode).
- **Progress bar** — `.scroll-progress` is hidden below 900px (the storefront's mobile split) on
  request: on a phone the 2px line only read as a broken bar under the status bar. Desktop keeps it.

Verified: `tsc --noEmit` clean · production `next build` exit 0 · smoke 59/0 · served HTML and CSS
re-checked against a dev product carrying three photos (home: 4 dot rows + 4 drag galleries,
`/products`: 1 + 1, PDP: dots in flow under the image and before the thumb strip). Those two extra
photos live in `public/uploads/demo/` and exist only in this dev DB — `public/uploads/*` is
git-ignored, so nothing about them ships.

## 14 · PDP desktop dots below the image — and the "Hydration failed" scare (2026-09-22)

**a) The dev-preview error was a stale build, not the dots.** The owner saw *"Hydration failed
because the initial UI does not match what was rendered on the server"* (1 of 2 errors) plus the
storefront's Oops card. The crash reporter (every `app/error.tsx` / `components/safe-section.tsx`
failure POSTs to `/api/client-error` → `AppLog` + `TrackingEvent`, i.e. Admin → Logs / Tracking)
had two rows at 16:07:58:

```
section featured:    Cannot read properties of undefined (reading 'call')
section bestsellers: Cannot read properties of undefined (reading 'call')
  at options.factory (…/_next/static/chunks/webpack.js:715)
```

That is the webpack runtime failing to find a module factory — the chunk *loaded* fine, the module
id inside it no longer exists. It matches the dev-server log for the same window, where a
production `next build` had just run over the `.next` of the **live** dev server (500s from
`webpack-runtime.js`). A prod build overwrites the dev server's webpack runtime, so the open tab
receives an HTML/JS pair that cannot hydrate → overlay error + root error boundary + the two
section fallbacks (the sections legitimately disappear because `SafeSection` caught it). After
`rm -rf .next` + restart the same browser went on to load `/`, `/products`, a PDP and `/cart` with
zero further reports — no dot markup was involved.

- **Hardening**: the layout's recovery script only watched for *failed* chunk requests; this
  failure is a request that succeeds and then throws. It now also matches the webpack signature
  above, reports it (with the bundle filename) to Admin → Logs, and reloads once with the
  cache-busting `_r` — same one-per-session guard, so a reload loop is impossible.
- **Ops note**: never run `next build` while a dev server owns that `.next`. Stop the dev server
  first, then wipe `.next` before starting it again (second time this has hit; the first was the
  same-day `MODULE_NOT_FOUND './8948.js'`).

**b) Desktop PDP dots now sit under the image too** (owner: *"PDP-র ডেস্কটপেও ছবির নিচে একই ডট"*).
They used to be white pills floating over the bottom of the photo (8px, active 20px wide with a
4px radius). They are now the same row as everywhere else — one 6px light dot per photo, the
current one 9px and `var(--text)`, only a `.18s` colour/size transition.

- `.pdp-gallery-desktop` is `display: contents`, so the row is a grid item of `.pdp-gallery`
  (`72px` thumbs | photo): `grid-column: 2; grid-row: 2` puts it exactly under the photo while the
  thumbnail rail keeps column 1 — the same reading order as mobile (photo → dots → thumbs).
- Desktop means a pointer, so these stay real `role="tab"` buttons (click to jump, Tab + Enter
  works, visible focus ring); on the cards the dots stay decorative because the whole card is one
  `<a>`. `::after { inset: -10px -6px }` grows the 6px hit area without touching the photo above or
  the thumbnails below.
- Dark theme picks the desktop dots up with the others (inactive `rgba(255,255,255,.26)`).
- Deleted a leftover liquid-glass override (`rgba(20,20,20,.18)` + `backdrop-filter:none`) that was
  written for the over-the-photo dots and silently fought `.mgal-dots`' own alpha.

Verified: `tsc --noEmit` clean · production `next build` exit 0 · smoke 59/0 · served HTML on the
3-photo dev product reads `mobile gallery → main image → gal-dots (3 buttons, 1 active) → thumbs` ·
served CSS carries the new `.gal-dots` rules, the old absolute/white-pill rule and the stale
override are gone · all 5 inline scripts pass `node --check` · dev DB back to baseline (ORD-1001
only, WaMessage 0).

## 15 · The preview's "Oops" card, for real — self-healing that repeats (2026-09-22 late)

The owner's screenshot showed the storefront's Oops card while every server check returned 200
(`curl` on all routes, and the whole smoke suite). The crash reporter had the answer again:

```
16:21:02  stale bundle: … (reading 'call') @ webpack.js?v=1790094056174     ← the §14 monitor
16:21:02  section featured / bestsellers: … (reading 'call')
16:21:06  after the automatic _r reload   section featured / bestsellers: …   url "/?_r=…"
16:26:12  clean .next, fresh load         section featured / bestsellers: …
```

The stack is the tell — it is **not** a failed request:

```
mountLazyComponent → readChunk → initializeModuleChunk → requireModule → __webpack_require__ → options.factory (undefined)
```

The Flight payload asks for a module whose chunk the client runtime *already believes* is installed.
`next dev` reassigns which module lives in which chunk on every recompilation (each newly compiled
route, each edited file), so a tab that loaded a page before a recompile asks for a chunk it will
never re-fetch and the module is simply not in it any more. Measured with a probe: chunk **files**
stay byte-identical across compiles (`app-pages-internals.js` md5 unchanged after compiling four more
routes) and only the build id moves — so it is the client's in-memory chunk → module map that goes
stale. That is why no amount of curl/SSR checking can see it, and why only a reload fixes it. The two
sections that fail are the ones whose client components are lazily mounted (`Carousel` + the cards
inside it); the same code path is what a deploy produces in a phone's tab (see `app/error.tsx`).

**Why the card stayed on screen**: both recovery paths were one-shot *per tab*.
- the layout's chunk-error script started with `if (sessionStorage.getItem("sz_chunk_err")) return;`
  — it had already healed the tab once at 16:21:02, so every later failure was ignored;
- `app/error.tsx` started with `if (!attempts.includes(key))` — the key was already recorded, so the
  boundary rendered the card and never retried.

**Fix — same idea in both places, a time-based budget instead of a session-wide flag:**
- `app/layout.tsx` recovery script: one reload per minute, at most five per tab, and every occurrence
  is still reported to `/api/client-error` (that report is how this was diagnosed). It now matches the
  webpack signature (`Cannot read properties of undefined (reading 'call')`) and not just failed chunk
  requests / import rejections, and it exposes `window.__szHeal` for other components.
- `app/error.tsx`: up to 3 reloads per error, never two inside 15 s, and an attempt stops counting
  after 10 minutes — a tab that lives through a later deploy heals again instead of sitting on the card.
- `components/safe-section.tsx`: when a *section* dies from the same bundle error, it asks the root
  script to heal, so a half-empty page recovers by itself instead of staying half-empty.

**Executable verification** (runs the real string out of `app/layout.tsx`):
`node scripts/_sandbox/heal-test.mjs` → **8/8** — heals a stale bundle, keeps the `_r` cache-buster,
refuses a second reload inside a minute, reloads again after one, caps at 5 per tab, and still reports
every failure. Plus `tsc --noEmit` clean · production build exit 0 · smoke 59/0 · the served bundles
carry the new logic (`app/error.js` → budget + TTL, `app/page.js` → the heal hookup), and all inline
scripts pass `node --check`.

**Ops notes** (both now recorded): never run `next build` while a dev server owns that `.next`; and
after any restart/rebuild the open tabs must reload — the dev-only watchdog does that automatically
for the preview (that is what clears the card without anyone clicking).

## 16 · Why the product page kept falling into the Oops card — the "immutable" dev chunks (2026-09-22 night)

Root cause, with a one-line proof:

```
$ curl -sI http://127.0.0.1:3001/_next/static/chunks/app-pages-internals.js
Cache-Control: public, max-age=31536000, immutable
```

That header came from **our own** rule in `next.config.mjs` (`source: "/_next/static/:path*"`), written
on the production-only assumption in its comment — "hashed filenames". In `next dev` the filenames are
**not** hashed (`app/page.js`, `app-pages-internals.js`, `main-app.js`, `not-found-boundary.js`,
`redirect-boundary.js` …) and their **content changes on every recompile**. So any browser that touched
the dev preview cached those chunks **for a year and never revalidated**:

- after a rebuild (or `rm -rf .next`) the browser kept the old copies while the fresh HTML/flight
  payload expected the new ones → webpack `options.factory` undefined → sections disappeared, then the
  route fell into `app/error.tsx` → the Oops card;
- only the two chunks referenced as `…?v=<build id>` were ever re-fetched (their query changed);
  everything else came out of the year-long cache. That is why **reloads did not help — not even the
  automatic `_r` ones added in §15** — and why it hit `/` and `/products/[slug]` in the browser but
  never in `curl`.

**Fix**
- `next.config.mjs`: the static-asset rule is now environment-aware — `immutable, max-age=31536000`
  **only in production** (where Next hashes the names) and `no-store, must-revalidate` in development.
  Verified by curl: dev chunks (with and without `?v=`) answer `no-store`; prod chunks answer
  `immutable` and every URL carries a content hash.
- The preview now runs from a **production build**, so the poisoned URLs can never be reused. A new
  `distDir` override (`NEXT_DIST_DIR`, default `.next` — Docker/deploys untouched) lets `npm run build`
  write `.next-prod` **without touching the dev server's `.next`** (sharing one directory is what
  corrupted builds in §14). Preview = `NEXT_DIST_DIR=.next-prod next start -p 3001`; the dev server
  used for smoke runs moved to `:3002`. Because production chunk names are content-hashed
  (`loading-9745a1ccd6968308.js`), a browser holding the old unhashed URLs simply never asks for them
  again — no cache clearing needed on the owner's side.
- `.gitignore`: `.next-prod`.

**Test order** (owner's request) — placed through the production preview's own API with the exact
payload the checkout page sends:

```
POST /api/checkout → 200 {"ok":true,"code":"ORD-1006","total":970,"risk":"LOW"}
  Order      ORD-1006 · COD · subtotal 890 + delivery 80 = 970 · INSIDE_DHAKA · PENDING · customerId 6
  OrderItem  Relaxed Heavyweight Tee (variant #34, S/White) ×1
  Customer   "Test Customer (Arena)" 01700000099 created
  WhatsApp   AUTO order-confirm QUEUED → 8801700000099 (no device connected in this sandbox)
  Tracking   POST /api/track/order {code, phone} → 200 · PENDING · ৳970 · 1 item
  Success    /order/success?code=ORD-1006 renders the confirmation + invoice link
  Admin      login 200 · order visible in /api/admin/orders (list + detail), status PENDING
  Stock      unchanged on purpose — this design deducts stock at DELIVERY (stockDeducted stays false)
```

Verified: `tsc --noEmit` clean · production build exit 0 · smoke **59/0** (run against the dev server)
· preview pages 200 with hashed chunk URLs · dev + prod cache headers checked by curl. The §14/§15
self-healing stays (it is what saves a real deploy in an open tab); with the cache actually fixed it
should stop being needed in dev.

## 17 · "You may also like" could not be swiped at all — and the tap path, second pass (2026-09-22, later)

The owner's phone still showed the §12 symptoms: *"home page ba product page ba you may also like
section theke product e click korle page open hoy na, 2 bar korte hoy"*, *"mobile e product swipe
korle change hoy na"*. §12 fixed real causes (hover-first taps, double-tap zoom, `.reveal` moving
the tap target, native-scroll rails) — this pass found one that nothing had touched, and it is
reproducible in a desktop browser, no iPhone required.

**a) The PDP's "you may also like" rail had no gesture handler at all.** `app/products/[slug]/page.tsx`
rendered its own `.rel-carousel > .rel-scroll > .rel-page…` markup inline (server component, no
hooks) while `components/related-carousel.tsx` — the component written to own that rail, with the
swipe machine behind it — was only used by the throwaway harness. `.rel-scroll` carries
`touch-action: pan-y`, i.e. the browser is explicitly told **not** to pan it horizontally, so with
nothing in JS the rail could not be moved by touch at all: swipe = nothing, tap = the card opens
(hence "product swipe korle change hoy na" in that section specifically).

Evidence (Chrome DevTools protocol, `DOMDebugger.getEventListeners`, phone emulation):

```
.crs-track (home rail)  → scroll, touchstart, touchmove, touchend, touchcancel, pointerdown, dragstart
.rel-scroll (PDP rail)  → scroll          ← React's onScroll only; no touch listeners at all
.cg (card gallery)      → touchstart, touchmove, touchend, touchcancel, pointerdown, dragstart
```

Fix: the PDP renders `<RelatedCarousel items={…} dots />`. Same classes, same 2×2 pages, same bare
dots; the component now also forwards `preorder`/`sizes` to the card, so the cards look identical to
the desktop grid next to them, and it flattens the row's `images` (`{url}[]`) to URLs — passing
strings straight through made every related card fall back to the single-photo `CardImg`, i.e. it
lost its gallery and its dots.

`.rel-dots`/`.rel-dot` had no CSS rule anywhere in the repo: the spans rendered zero-sized, so the
rail showed no sign of having more than one page. They are styled now like the dots already used on
the card photos (`.pcard-dots`) and the home rails (`.crs-dots`), and they follow the page as you
swipe. `RelatedCarousel` clamps `goTo`, keeps two pages of slack off the DOM for huge categories
(`cap`), and the arrows path stays available for callers that want the counter chrome instead.

**b) One gesture machine, one place to look.** `components/use-swipe.ts` is now the only drag
engine, shared by `card-gallery.tsx` (card photos) and `swipe-rail.ts` (home rails + the PDP rail).
Its rules, all of them written against WebKit's touch behaviour: touch events with a **non-passive
`touchmove`** (React attaches `touchmove` passively at the root, so `preventDefault` from a React
handler is a no-op); the drag is taken from the browser (`preventDefault`) the moment the axis is
decided horizontal, so nothing is left to cancel mid-gesture; vertical intent is handed straight
back and is never prevented, so the page still scrolls naturally over a photo; no
`setPointerCapture` anywhere (it retargets the click after a tap, and iOS 13–15.4 ignored touch
capture entirely); a `touchcancel` (call, notification, pinch, system gesture) releases the gesture
with the distance already travelled instead of rewinding it; and the click that follows a *drag* is
swallowed in the capture phase, while a *tap* is never swallowed — a swipe can never open the PDP
and a single tap always can.

The CSS side of the same wound: `.pcard-badges` (the sale / TRENDING chips) sits at the top-left
of the photo as a **sibling** of the gallery, so a thumb landing on a chip reached neither the
gallery nor — for a rail — anything that could page it. The row is decoration on a link that already
handles the tap, so it is `pointer-events: none` now: the gesture goes to the photo underneath it,
and a tap still opens the product.

**c) The single-photo card's touch intent no longer renders mid-tap.** `components/card-img.tsx`
warmed the image and called `router.prefetch()` from `onTouchStart`; the prefetch is a router-state
update, i.e. a React render between `touchstart` and the click the browser is about to synthesize —
the same "the tree under the finger changed, so WebKit drops the tap" pattern as §12's `.reveal`
fix. The image warm still happens immediately (network only, detached `Image()`), the prefetch is
deferred one frame. `card-gallery.tsx` follows the same rule: `touchstart` touches nothing, the
gallery paints from the first drag move, and neighbour photos are preloaded as detached `Image()`
objects with the `<img>` mount pushed to the next frame.

**Verified in the sandbox**

```
real-page suite   18/18   scripts/_sandbox/gesture/real.mjs  (phone emulation + CDP touch)
  home       swipe on a photo turns the photo (rail stays, no navigation) ·
             the tap right after that swipe opens the PDP · swipe on the info area turns the rail
  /products  same on the grid · clean single tap opens the PDP ·
             vertical drag scrolls the page and leaves the photo alone
  PDP        related rail: photo swipe, rail paging (dots follow 0 → 1), single tap opens the PDP
  desktop    arrow click turns the photo (no navigation) · plain click opens the PDP ·
             mouse drag turns the photo (no navigation) · arrows stay inside
             `@media (hover: hover) and (pointer: fine)`
pure decision tests  22/22  scripts/_sandbox/gesture/pure-test.mjs  (railTarget 13 · galleryTarget 9)
tsc --noEmit       14 errors, all pre-existing Prisma-stand-in typing in unrelated admin/API files
                   (HEAD measured 16 on the same stand-in — this change adds none)
npm test           47/0 against the offline Prisma stand-in (the coupon / COD order / tracking
                   checks need rows to exist; a normal checkout runs them on the real sqlite DB)
```

The temporary `/touch-test` harness page used for the earlier probes is deleted; every check above
now runs against the real pages. Two sandbox-only helpers live in `scripts/_sandbox/` (git-ignored,
never shipped): `prisma-stub/install.sh` restores the offline Prisma stand-in that `npm ci` cannot
generate here, and `gesture/` holds the suites. What no sandbox can prove is the iPhone itself —
which is exactly why the fix for the reported symptom is a handler that was simply missing, and why
the machine keeps away from every WebKit-specific trick §12 listed.


## 17b · The same second pass, from the other branch (PR #3 → `main`, 2026-09-23)

*Merged in from `origin/main` for the record — the parallel pass landed there while this branch was
being tested. Its five findings are the same five, arrived at independently; see the merge note at
the end for which parts of it the code uses today.*

§12 removed the three *classes* of cause (unguarded hover styling, double-tap zoom, entrance
animations that move the tap target). This pass came out of re-reading `card-gallery.tsx` against
the Pointer Events spec and the owner's acceptance list — one tap opens a product, a swipe changes
the photo (and its dot) without opening it, a vertical drag scrolls the page. Five things were
still wrong or fragile:

1. **One unguarded hover rule survived §12.** `.pcard:hover .pcard-img .cg-img { transform: none }`
   sat outside `@media (hover: hover)`. It exists only to cancel the desktop hover zoom on a
   swipe gallery, but on a phone iOS applies `:hover` on the *first* tap — repainting the very
   image under the finger, which makes WebKit drop the synthesized click. It is now inside the
   hover guard, and the audit scans **every** `:hover` rule structurally (a rule that changes
   transform/size/display/visibility must be inside `@media (hover: hover)`), so the next one
   cannot slip in unnoticed.

2. **Pointer capture was taken on every pointerdown.** Per the Pointer Events spec a captured
   pointer retargets the compatibility mouse events (including `click`) to the capturing element,
   and WebKit's implicit-capture handling is famously unreliable there (iOS 13–15.4 silently does
   not redirect at all). `swipe-rail.ts` already carries the lesson in a comment — "capturing on
   pointerdown would retarget the synthesized click to the rail and the card under the finger
   would stop opening". `card-gallery.tsx` was still doing it. Capture is now taken at the axis
   lock, i.e. only once the gesture is definitely a drag: a tap is handled exactly as if the card
   had no gesture handlers at all, while a drag that wanders off the card is still followed.

3. **The swallowed click was a blind 350ms flag.** Every deliberate tap inside that window died —
   the other half of "product e click korle 2 bar lagbe", and the reason a swipe-then-tap (a
   natural way to open the photo you just found) needed a second try. The plan now records where
   the finger left the screen, and `shouldSwallow()` demands the click arrive **in time and in
   place** (≤300ms, ≤28px). A fresh tap a thumb away is never swallowed, however soon it follows
   a swipe. Clicks on the desktop arrows are exempt by design.

4. **The tap/drag decision read the rubber-banded distance.** At the first/last photo a 30px drag
   compresses to ~10px, i.e. inside the tap slop, so a genuine drag could stop being treated as
   one and the browser's click could open the product. Raw finger travel (`d.raw`) now decides
   tap vs drag; the resisted value is only ever painted.

5. **The thresholds had drifted apart.** They now live once, in `components/gallery-gesture.ts`
   (axis lock 6px, tap slop 12px, 18% travel, 0.35px/ms flick, 300ms/28px swallow), pure and
   dependency-free, with the component owning only the DOM side effects.

**Verified.** `npm run test:touch` → `touch-audit: 39/0`: the three owner rules as assertions
against the pure module, the structural CSS scan, and wiring guards (capture at the axis lock, no
blind flag, raw travel, dots follow the photo, QuickAdd stays a sibling of the card link).
`scripts/_sandbox/card-tap-test.cjs` → `card-tap-test: 14/0` in a real browser: Chromium with a
390×844 touch screen and an iPhone user-agent, driving genuine `Input.dispatchTouchEvent` gestures
(tap, tap-with-wobble, swipe, swipe-back, mouse drag, vertical drags) against the real
`ProductCard`/`CardMedia`/`CardGallery` and the real `globals.css`, asserting the URL, the photo
index, the active dot and `window.scrollY`. Negative controls: each of the three fixes was
re-broken on purpose and the audit failed (`37/2`, `37/2`, `38/1`) before the code was restored.
`tsc --noEmit` clean · production `next build` exit 0.

**What this cannot prove.** Chromium fires a compatibility click after a touch drag; iOS WebKit
does *not*, so the blind-timer half of the report cannot be reproduced in a headless Chromium run
— which is exactly why the decision logic is pure and the iOS sequence (drag, no click, then a
deliberate tap elsewhere) is asserted in `touch-audit.mjs` instead. The `setPointerCapture`
retargeting is a WebKit-specific behaviour for the same reason. The last mile stays the owner's
thumb on the phone: one tap → PDP, swipe → photo + dot, vertical drag → page scroll.
`npm test` (the 59-check smoke suite) needs a live database and a running server; it was **not**
re-run here (this sandbox cannot download the Prisma engine), and nothing in this change touches
an API route, a query or a page's data path.

**Merge note (2026-09-23, the merge into `main`).** Both passes agreed on the important things — the
hover guard (1), the place-and-time swallow (3), raw travel deciding tap vs drag (4), one pure module
for the thresholds (5) — and the merge keeps those. Where they differ, the implementation that stayed
is this branch's: `components/gesture-math.ts` + a DOM-only `components/use-swipe.ts` shared with the
rails (§18), driven by **touch events with a non-passive `touchmove`** instead of pointer capture, so
(i) the home rails and the PDP "you may also like" rail move on a phone at all, which was the first
half of the owner's report, and (ii) a `pointercancel` can no longer eat a swipe. Pointer capture was
not "moved to the axis lock" here — it is gone from every surface, because the axis lock already
takes the gesture from the browser. `components/gallery-gesture.ts` was removed with the merge (its
only importer was the pointer-event gallery) and `.cg .cg-img.nodrag` with it, as dead CSS.
Everything in the section below that describes those two is history, not the code in `main` today.

Three checks from the other branch's audit were worth adopting (this branch already had its own
structural `:hover` scan): the "entrance animations on a touch screen never MOVE the card" rule, the
whole-pixel track paint, and "the dots follow the photo". Its `gallery-gesture.ts` and
`.cg .cg-img.nodrag` are gone; nothing else referenced either.

**Verified on the merged tree** (same sandbox, same suites):

```
npm run test:touch   52/0   (47 before the merge + the four checks adopted from the other branch)
real.mjs             21/0   home · /products · PDP related · desktop
taptight.mjs          6/0   swipe→tap 60 ms, swipe→tap no gap, swipe alone, rail swipe→tap,
                            two drags, stolen gesture
npm test             47/0   the repo's own smoke suite
tsc --noEmit         14 errors, all pre-existing Prisma-stand-in typing; measured 15 on
                            origin/main with the same stand-in → adds none
```

## 18 · The gesture maths, out in the open — and one hover rule that was still stealing the first tap (2026-09-23)

§17 got the behaviour right. This pass made it *provable*, and the proof immediately found one more
real cause of "open korte 2 bar tap korte hoy".

**a) The audit found an unguarded `:hover` rule sitting on the photo.**

```
.pcard:hover .pcard-img .cg-img { transform: none; }      ← 402cc14, not inside any @media
```

On a touch screen the browser applies `:hover` to whatever the first tap lands on. When that
"hover" state changes the element the finger is on, iOS spends the first tap applying it and the
click that should have opened the product never happens — which is precisely the reported symptom,
on the product cards, in all three areas. It is wrapped in `@media (hover: hover)` now (the same
guard every other hover rule in `globals.css` already had, and the same thing the parallel `main`
branch's second pass did to this very line). Nothing changes visually: on a touch screen the zoom it
cancels lives inside a `@media (hover: hover)` block too, so there was never a transform to reset.

The check that caught it is now part of the test suite: *no unguarded `:hover` rule may change the
geometry of the thing under the finger* (`scripts/touch-audit.mjs`).

**b) The gesture maths moved into `components/gesture-math.ts` — pure, dependency-free.**

`lockAxis` · `isDrag` · `resist` · `slideAfter` · `railTarget` · `swallowPlan` · `shouldSwallow`,
with the thresholds (`AXIS_LOCK_PX 6`, `TAP_SLOP_PX 12`, `MOVE_RATIO 0.18`, `FLICK_VELOCITY 0.35`,
`RESIST 0.35`, `SWALLOW_MS 300`, `SWALLOW_RADIUS_PX 28`). The card gallery and the rails both import
from it (`galleryTarget` / `railTarget` stay exported as aliases), so the two surfaces can no longer
drift apart, and every rule can be asserted in node without a browser, an install or a database:
`components/use-swipe.ts` is left with the DOM half only.

**c) The acceptance test is committed, and runs with zero new dependencies.**

`npm run test:touch` → `scripts/touch-audit.mjs`: the three rules the owner tests by thumb, the
release/cancel maths, the CSS contract (touch-action, the hover guards, the tap-eating badge row) and
the wiring a pure function cannot see (no `setPointerCapture` anywhere, a real non-passive
`touchmove`, the swallow checked by **place and time** instead of a timer, no `useState` in the drag
machine, the rail skipping `.cg-swipeable`, the arrow press never starting a drag). It compiles the
maths with the repo's own TypeScript and runs it in a bare `vm` context, so an accidental import
into that file fails the audit instead of shipping.

**d) The browser half grew teeth.** The suites now install an event recorder inside the page
(`helpers.mjs` → `watch`), so an assertion is not just "the photo changed": a drag must receive **no
`pointercancel`**, and the tap that follows it must produce a click that is **not** swallowed. New
cases: pinch-zoom (started on a card) changes nothing and leaves the page scale at 1; a
`touchcancel` half-way through a drag settles on the photo the thumb was heading for; two drags back
to back advance two photos; a swipe followed by a tap **60 ms later** — and one with no gap at all —
still opens the product in a single tap.

One thing worth writing down for the next person: a tap that lands on the *edge* of a card while a
rail is still settling can have its click retargeted to the nearest common ancestor by the browser.
That is correct engine behaviour (the element under the finger changed between `touchstart` and
`touchend`), not a lost tap, and it is why the suites aim at the middle of a card, and why
`pull`/`pullInside` refuse to drag a finger off the screen.

**Verified (same sandbox, offline Prisma stand-in with a 12-product demo catalogue)**

```
npm run test:touch   47/0    scripts/touch-audit.mjs
real.mjs             21/0    home (photo + rail, tap-after-swipe) · /products (photo, clean tap,
                             tap-after-swipe, vertical scroll, pinch) · PDP related (photo, tap,
                             rail paging + live dots) · desktop (arrow, plain click, mouse drag,
                             hover/fine-pointer gate)
taptight.mjs          6/0    the back-to-back sequences above
npm test             47/0    the repo's own smoke suite (coupon, COD checkout, tracking, SEO, CSP…)
tsc --noEmit         14 errors, all pre-existing Prisma-stand-in typing in unrelated admin/API
                             files; measured 15 on the same stand-in at `origin/main` → adds none
```

`scripts/_sandbox/` (git-ignored, never shipped) now has `setup.sh` to rebuild the whole offline
environment — `npm ci --ignore-scripts`, the Prisma stand-in, puppeteer + the sandbox Chromium — and
`gesture/README.md` with the run recipes. The pure audit is the part that lives in the repo, so the
three rules stay guarded on every checkout.

Note for the merge: `origin/main` carries a *different* second pass at these same symptoms
(PR #3, `components/gallery-gesture.ts` + pointer events). This branch's engine is independent of it
and is the one the sandbox above exercises end to end; the only line both passes agreed on is the
hover guard in (a).
## Previous audit conclusions — historical, superseded by §19

- **Checkout pricing**: `POST /api/checkout` already re-loads products and re-prices server-side
  ("never trust client prices"), enforces per-variant stock, runs in a `$transaction` with atomic
  coupon consumption, and rate-limits. My audit note asking to verify this is **closed — it is
  correct**. One dead branch: `SoldOutError` is caught but never thrown; the `class SoldOutError`
  block and its `if (e instanceof SoldOutError)` are unreachable (harmless).
- **Stock decrement at delivery** (Steadfast flow) left as designed.
- **Role/permission model**, audit log, bcrypt dummy-compare (no user-enumeration timing leak) —
  already good.
- No database was touched in production; no deploy was triggered.


## 19 · Real-database security and commerce regression audit (2026-10-01)

Branch: `arena/01a0f869-sinzo-commerce`. This pass supersedes the historical
“checkout already correct / permission model already good” conclusions above.
Those earlier checks used a demo stand-in; the HTTP/database checks in this pass
use real Prisma SQLite queries/transactions and actual persisted fixtures.

### Bugs fixed

**Authentication and authorization**
- Customer tokens and password-step 2FA tickets shared the signing context and
  could be interpreted as admin sessions. Tokens are now purpose-separated,
  strictly validated, signature/expiry checked, and backed by the current DB
  user's active state, role, and session version. Published placeholder signing
  keys are refused; production URL-token authentication is disabled.
- Server-rendered admin data pages, printable order slips, blog mutations, and
  user mutations now enforce the relevant current-role permission. The panel
  shell also checks permission before querying private badge aggregates.
- Cookie-only customer profile/update requests now authenticate; canonical
  phone/account state is read from the current customer record, not stale claims.
- 2FA tickets are unique, expiry/version bound, and consumed atomically. Concurrent
  recovery-code/ticket use succeeds once; replay/revoked tickets fail. Team
  management's documented own-password restriction is now enforced.

**Checkout, coupons, and configuration**
- Reject invalid/fractional/oversize quantities, invalid/foreign/missing variants,
  unavailable products, invalid payment methods, and aggregate stock bypasses
  across repeated lines or different sizes. Zero variant prices are honored by
  the server. Quantities are never silently changed during checkout.
- Shared UI/server totals honor explicit zero fees, threshold zero (promotion
  disabled), configured gift-wrap prices, discounted subtotal, and COD toggles.
- Preview and checkout share date/minimum/usage/customer/first-order coupon
  validation and canonical phone handling. Checkout validates and atomically
  consumes coupons; concurrent requests cannot exceed global limits. Discounts
  are capped and rejected orders do not consume coupon uses.
- Nested masked settings saves no longer overwrite real credentials. Known
  courier/Meta/OAuth/SMTP/SMS/Telegram/WA bridge secrets are masked, internal
  security settings are excluded, and malformed/negative fee settings fail.
- Embedded config/article JSON escapes `<` to prevent script-tag breakout.

**Inventory and order lifecycle**
- Single, bulk, and courier status updates share an atomic order/inventory path.
  Repeated delivery cannot deduct twice; concurrent return/cancel cannot restock
  twice; genuine redelivery deducts again. Item edits adjust only the actual
  deduction delta and invalid edits roll back the entire transaction.
- New nullable `OrderItem.stockDeductedQty` records per-line actual deductions.
  Short-stock delivery stays nonnegative; returning it cannot invent undeducted
  stock. A legacy ledger/claim compatibility guard handles stale return flags.
- Manual restocks now lock before reading/computing a balance: concurrent adds
  and delivery/restock combinations no longer overwrite inventory. Exact stock
  take/cost zero are accepted; fractional/blank/invalid additions, negative
  resulting balances, integer overflow, invalid costs/modes, and bad filters
  are rejected/bounded. Stock and ledger commit together; notification failures
  after commit cannot cause a false restock error/retry.
- **Business policy preserved:** checkout does not reserve/deduct inventory;
  inventory deduction still happens at delivery.

**Runtime, dependencies, and repeatable checks**
- Upgrade Next.js to 15.5.27, nodemailer to 10.0.13, and override postcss to 8.5.28;
  update asynchronous cookies/params/searchParams for Next 15. Dependency audit: 0.
- Touch-only hover tooltip no longer changes geometry on the first tap.
- Docker now includes the runtime additive schema script. `.dockerignore`
  excludes local dependencies/builds/env/DB/WA sessions and sandbox utilities.
  Migration URL examples are generic; CI/Docker build args no longer contain a live DATABASE_URL (including secret
  build args, which leak via provenance). Configure the DB only at runtime.
- Dev startup generates the real Prisma client instead of copying an incomplete
  in-memory stand-in. `.env.*` secrets are git-ignored; `.env.example` stays tracked.
- Added dependency-free TS unit tests and guarded real HTTP/DB regression tests.
  Smoke uses a fresh customer phone/event ID per run and restores original shipping
  settings, rather than failing legitimate coupon limits or overwriting store fees.

### Verified, not assumed

| Check | Result |
| --- | --- |
| `npm run typecheck` | passed |
| `npm run test:unit` | 38 passed, 0 failed |
| `npm run test:touch` | 52 passed, 0 failed |
| `AUDIT_ALLOW_MUTATIONS=1 npm run test:api` | 83 passed, 0 failed |
| `npm test` (seeded local smoke) | 60 passed, 0 failed |
| Actual mobile Chromium, 390 × 844 | 6 passed; no hydration/uncaught JS errors |
| Optimized Next.js production-mode build | passed with the real local SQLite client |
| `npm audit` | 0 vulnerabilities |
| Shell/JS syntax checks, `git diff --check` | passed |

The browser checks cover PDP size selection/add-to-cart, threshold-zero cart
shipping, matching checkout/wrap totals, disabled COD, unauthorized page redirect,
and JS/hydration errors. App Router streaming redirects can return HTTP 200 with
an RSC/meta redirect; regressions verify the target and absence of private props,
not an incorrect unconditional expectation of HTTP 307.

Commands/fixture safety are documented in README. API fixtures and settings are
cleaned/restored in `finally`; the older smoke intentionally leaves a demo order.
The sandbox-only Chromium runner is ignored rather than adding heavyweight browser
packages to application dependencies.

### Deployment requirements and limits

1. **Rotate the database credential formerly committed to the workflow.** Removal
   from the working tree does not remove it from Git history or old image metadata.
   Do not pass replacement credentials as build args. Configure a persistent,
   random `SESSION_SECRET` in every runtime process; the emergency random fallback
   is not suitable for deployment across workers/restarts.
2. Back up and review, then apply `npm run db:push:prod` before rollout; this repo
   has no migration history for `prisma migrate deploy` to initialize it. The new
   nullable stock column must exist. Runtime additive DDL is only a safety net.
   No historical production stock balances were recalculated automatically.
3. Native Prisma binary downloads were blocked in this sandbox. Verification used
   Prisma's real SQLite WASM engine/libSQL adapter with real generated types/data,
   not a fake client. The optimized build used a separate `.next-prod` directory
   (`NEXT_DIST_DIR=.next-prod next build`) so it did not corrupt the running dev
   preview. Normal native/PostgreSQL runtime and Docker image execution were **not
   verified here**; run staging PostgreSQL/Docker checks before deployment.
4. No production database access or deployment was performed. This is a targeted
   regression audit, not a guarantee that every existing feature/provider is bug-free.
   Broader persisted-cart/size-switch/coupon-refresh UX and live integrations remain
   candidates for further coverage; server checkout validation is authoritative.


## 20 · All-review autoplay + advanced height/weight-only sizing (2026-10-02)

### Homepage reviews
- Fetch **all APPROVED reviews**, featured first, with stable ordering. Removed the
  four-review cap and the featured/fallback query that could repeat the same row.
  Query only public display fields; pending/rejected reviews and phones stay private.
- One seamless CSS marquee runs on mobile, tablet and desktop. Removed the reviews
  carousel's left/right arrows and dots; other storefront carousels are unchanged.
- Short lists repeat complete sets to fill the track. Decorative clones are hidden
  from assistive technology; every original review is represented once accessibly.
  Desktop hover/keyboard focus pauses; a mobile tap cannot cause sticky hover pause.
  Reduced-motion visitors get all original cards in a manually scrollable list.

### Size recommendation
- Customer inputs remain **height + weight only**, as requested. FT/IN and CM work;
  switching units preserves the measurement. Decimal weights interpolate smoothly,
  rather than falling into gaps in the former narrow rule table.
- Height-adjusted weight estimates waist/chest proportions. Product title/category
  distinguishes wide-leg/regular pants (waist numbers) from shirts (chest numbers).
  Shirt slim/regular/oversized styles use different ease; wide legs do not arbitrarily
  upsize the waist. Numeric and alphabet guides are shown together.
- Recognize single numeric runs, alpha aliases (2XL/XXL, 3XL/XXXL), mixed size runs,
  and combined labels. Only actual configured variants can be selected. Equivalent
  numeric/alpha variants offer both choices when both are configured.
- Recognizable HTML chart measurements override generic mappings, including CM/IN,
  explicit half-chest, body charts and ranges. Collar/EU/custom numbers need a chart.
  A per-product image chart is not silently replaced with a different category table.
- Keep out-of-stock variants in the PDP size data, choose an initially purchasable
  variant, and check selected color plus real product/variant stock. A correct but
  sold-out size stays labeled unavailable; unrelated stocked sizes are not substituted.
  “Use size” selects the real variant and resets quantity. Zero-priced variants stay zero.
- This is an **estimated fit guide**, not a claim of 100% perfect fit: height/weight
  cannot determine every body proportion or brand cut. The UI states this and links
  the size chart; incompatible/unsupported measurements get a safe fallback.
  Measurements stay client-side; no new collection endpoint or extra body inputs.

### Verification
- `npm run check`: TypeScript, **60 unit regressions**, **52 touch checks** passed.
- Real Chromium: **15 feature checks** passed across 390px mobile, 768px tablet,
  1440px desktop and reduced-motion mode; no hydration/uncaught JS errors.
  Includes all-review/privacy coverage, actual animation/touch/hover behavior,
  numeric pants/shirts, alpha/mixed variants, color stock, unit conversion,
  invalid input, selection, zero pricing and chart priority/opening.
- Optimized Next.js production-mode build passed using the existing real local
  SQLite/WASM environment (native/PostgreSQL/Docker limits from §19 still apply).
- Existing HTTP/database regressions: **83/83**; seeded smoke: **60/60** also passed.
- Browser fixtures were cleaned after the checks. No production deploy/database change.


## 21 · Historical abandoned recovery assessment — superseded by §22 (2026-10-02)

User asked whether recovery works. Application behavior was **not enabled/changed**
by this assessment. Guarded local HTTP/real SQLite check verified capture creates
an OPEN row and cleans its fixture. Local SMTP is unconfigured; no recovery email,
order, or customer contact was sent. A separate browser probe timed out, so no
successful end-to-end UI/email delivery verification is claimed here.

Findings from current source:
- Checkout capture only starts once name/phone/address are filled. Its effect omits
  email and cart quantities from dependencies, so later changes can remain stale;
  rapid address typing also consumes the five-capture-per-hour limit.
- Captured cart entries contain title/quantity/price, not product/variant IDs.
  Admin conversion also creates unlinked order items using captured client prices.
  That is not a reliable inventory/pricing-preserving recovery path.
- Email CTA is a generic `/checkout` URL. There is no signed cart restore flow or
  automatic coupon application. Same-browser persisted cart may remain, but the
  link cannot restore a saved checkout on a different browser/device.
- Email pass needs SMTP, an email address and an OPEN record inactive 45+ minutes.
  Manual run exists; no automatic scheduler is wired in repo. Live VPS scheduling
  and SMTP delivery have not been inspected or verified.
- Recovery GET has **no authentication/token validation**, unlike protected POST.
  Local probe returned SMTP-not-configured 400 on anonymous GET versus 401 on POST.
  With SMTP configured, the public GET can trigger the job. Concurrent passes also
  lack an atomic claim. Secure this before enabling production automation.


## 22 · Secure abandoned checkout recovery implementation (2026-10-02)

Implemented the requested end-to-end repair following §21. Configuration and
release instructions: [docs/ABANDONED-CART-RECOVERY.md](docs/ABANDONED-CART-RECOVERY.md).

- Debounced capture includes email, line quantities, zone, notes, wrap and coupon.
  Normalized international phones work; page exit can flush a bounded snapshot.
  Private browser keys avoid phone-based overwrites, revisions reject late writes,
  and an atomic converted marker prevents resurrecting completed checkouts.
- Version-2 snapshots retain real product/variant IDs and server-derived prices.
  Current prices/stock/configuration are revalidated at recovery/order conversion.
  Legacy title-only records are shown but never guessed into inventory orders.
- Signed, purpose-separated, contact-bound seven-day fragment links restore cart
  and delivery details in fresh browsers, apply eligible coupons, warn about changed
  stock/prices, and require consent before replacing an existing different cart.
  Link bearers are stripped from history/tracking; cart responses are no-store.
- Anonymous/cookie-authenticated GET cannot trigger email. Cron requires a strong
  runtime bearer key. Manual POST is marketing-permission guarded; automatic
  recovery requires explicit opt-in and the new worker/optional compose profile.
- Atomic dispatch claims and 24-hour phone/email cooldowns protect parallel passes.
  One automatic SMTP attempt per draft; failed/uncertain delivery needs provider
  review and explicit retry approval. SMTP acceptance is not a real-inbox guarantee.
- Customer recovery and admin conversion are idempotent, preserve SKU linkage,
  consume coupons once and close drafts transactionally. Delivery-time inventory
  policy remains unchanged; real delivery tests verify deductions. Staff preview
  current totals before conversion; converted records cannot be manually reopened.
- Private cooldown settings are excluded from ordinary configuration reads. Sender
  HTML is escaped, and marketing staff have a narrowly-scoped settings endpoint.

Verified locally: **73 unit tests / 52 touch checks / 51 HTTP+database+loopback SMTP
checks / 10 actual Chromium recovery checks**. Optimized production-mode compilation
passes using the genuine local SQLite/WASM client. The local database uses WAL to
avoid read/write contention during concurrent fixture/notification activity.

Deploy requirements: reviewed/backed-up production schema push (six new nullable/
defaulted draft fields plus indexes), persistent SESSION_SECRET, SMTP, public HTTPS
site URL and a separate CRON_SECRET. Automatic recovery is off until explicitly
enabled and scheduled. No real customer email or production deploy occurred.
Native PostgreSQL and Docker execution remain staging verification requirements.

## 23 · Meta Events Manager: "Send missing user data parameters" on AddToCart / ViewContent / InitiateCheckout (2026-12-26)

Reported from Events Manager → Datasets → Diagnostics (Conversions API, 28% of events
affected). The sample payload showed exactly why:

```json
"user_data": { "client_ip_address": "…", "client_user_agent": "…", "fbp": "…", "fbc": "…" }
```

No `em`, no `ph`, no `fn`/`ln`. Meta's diagnostics only count those *PII* keys — fbp, IP
and user agent do not satisfy the check — so every event that reached Meta without an
identity was flagged, and every event that did carry a phone was hashed in a format that
could never match.

What was actually wrong (all in the matching path, none of it in the Events API call):

1. **The phone was hashed in the local format.** `ph` was `sha256("01712345678")`. Meta
   wants the international number as digits only — `sha256("8801676450711")` — so even
   Purchase/AddToCart events that DID carry a phone matched nobody.
2. **AddToCart / ViewContent / InitiateCheckout have no identity to send.** They fire
   before the shopper types anything, and nothing else was shared between the browser and
   the server, so the CAPI copy of those events went out with fbp/IP/UA only.
3. **`_fbp` did not exist yet.** fbevents.js is deliberately deferred to after window load
   (LCP), so an event fired on mount found no `_fbp` cookie and sent none.
4. **`_fbc` was usually missing too**, even when the visit came from an ad click — the
   click id only ever lived in sessionStorage.
5. **Only the phone was cached** as identity; email and name were never captured, and the
   server Purchase had no link to the browser profile.
6. `country` was sent hashed on some versions and plain on others, and `0.0.0.0` (the
   `getClientIp()` fallback when no proxy header is usable) was forwarded as an IP.

The fix (one normaliser, one place that builds `user_data`):

- **`lib/meta-match.ts` (new)** normalises every identifier before it is hashed:
  `metaPhone()` → `880…` (accepts `01…`, `+880…`, `880…`, `00880…`, spaces/dashes),
  `metaEmail()` (trim/lowercase/validate), `metaPersonName()` (fn/ln split, latin letters
  only — a Bangla-only name is dropped instead of hashing to a value that can never
  match), `metaIp()` (private/loopback/`0.0.0.0` are not match signals), `metaFbp()` /
  `metaFbc()` / `metaFbcFromClid()`. Values that cannot be hashed in Meta's format are
  omitted, never sent as noise.
- **`lib/capi.ts`** builds `user_data` through `buildMetaUserData()`, which always carries
  `external_id`, `country`, fbp/fbc/IP/UA and every PII key available, and returns the
  keys it sent plus a `pii` list. A PII-less event is logged
  (`[capi] AddToCart: no PII match key …`) and stored as `piiKeys` on the tracking row.
- **Anonymous visitor id (`sz_uid`)**: created by a new head snippet
  (`id="sz-match-boot"`) *before* the pixel base code, used as `external_id` in the
  pixel's single `fbq('init', …)` and as a hashed `external_id` in every CAPI call. It is
  also stored in the order's `attribution`, so the server-side Purchase joins the same
  profile as the guest's AddToCart. No PII, first-party, 400 days, SameSite=Lax.
- **`_fbp` bootstrap**: the same snippet writes a Meta-format `_fbp`
  (`fb.1.<ms>.<random>`) when the cookie is absent; fbevents.js reuses it. The raw
  `fbclid` is now kept in `sz_fbclid`, and `/api/track/event` rebuilds an `fbc` from it
  when the pixel never wrote `_fbc`.
- **Identity cache widened**: `setTrackingEmail()` / `setTrackingName()` join
  `setTrackingPhone()` and are called from login, register, account, checkout (as the
  fields are typed), newsletter subscribe and the order-success page, so the browser pixel
  and CAPI carry `em`/`ph`/`fn`/`ln` from then on. The checkout's visitor id rides along
  in `attribution`; `meta-purchase.ts` forwards `visitorId` + `fbclid`.
- **`/api/track/event`** also reads `_fbp`, `_fbc`, `sz_fbc`, `sz_fbclid` and `sz_uid`
  from the request cookies, so a beacon (or an older client) can no longer produce a
  match-less event, and `event_source_url` is stripped through `safeTrackingUrl`.
- **Admin → Tracking** now shows a "Meta match data" card (`N of M recent CAPI events
  carried em/ph/fn/ln`) plus a per-row `no em/ph — anonymous` marker — the same
  measurement Events Manager uses, verifiable from the dashboard. "Send Test Event"
  sends phone + email + name so one click proves the whole path.

Tests: `tests/meta-match.test.cjs` (new, 8 tests) pins the normalisation, the assembled
`user_data`, the PII reporting and the browser/server shared visitor id;
`tests/purchase-tracking-guards.test.cjs` now loads the real normaliser.

Honest limit: a first-time visitor who has given us nothing still has no PII to send —
that is structural, and Meta's check will keep flagging exactly those events. The moment a
phone/email is typed at checkout, used to log in, or entered in the newsletter, that
identity is cached and every later event carries it (and the order's Purchase always has
phone + name, plus email when given).

## 24 · "Meta shows 20 orders, my dashboard shows 14" — Ads vs Site reconciliation (2026-12-26)

Reported by the shop owner: Ads Manager counts 20 purchases, the admin dashboard counts 14.
Nothing is broken in the checkout — the two numbers answer different questions, and one of
the answers was measurable from our own data. New page: **Admin → Growth tools → Ads vs
Site** (`/admin/tracking/reconcile`), plus a link in Tracking & Pixels.

What the page measures (all in one pure function, `lib/meta-reconcile.ts`, so it is tested
without a database):

- **Orders per deployment channel.** This store runs a VPS storefront *and* a Vercel
  deployment; each panel isolates its own orders (`Order.channel`,
  `lib/deploy-channel.ts`, `app/api/admin/orders/route.ts`), and **both send Purchase to
  the same Meta dataset**. Meta adds them up, a panel does not. `?channel=all` on Orders
  shows both.
- **Purchase events the server actually sent and Meta accepted** (distinct event ids from
  `TrackingEvent where name="Purchase" and source="capi"`), matched against order codes.
- **Orphan event ids** — purchases Meta counted that no order here explains: the “Send
  Test Event” button used without a Test Event Code, manual resends, legacy ids, or a
  second site on the same pixel.
- **Pixel-only ids** — browser events whose id the server never used, i.e. one sale Meta
  could count twice because the pixel and CAPI did not share an event id.
- **Orders that never reached Meta** (these make Meta *under*-count).
- **Cancelled/returned orders** that Meta keeps counting, and a day-by-day table in
  Asia/Dhaka so the range can be compared with Ads Manager directly.

`app/api/admin/tracking/test/route.ts` now **requires a Test Event Code** for both Meta and
TikTok: without one, that button recorded a genuine Purchase in the dataset, so every click
inflated Ads Manager and attributed “conversions with no order behind them”. The error
message says exactly whose count it would have corrupted.

`tests/meta-reconcile.test.cjs` (new, 6 tests) covers the two-deployment split, orphan ids,
retry dedup, pixel-only ids, orders without events and Dhaka day bucketing.

How to read a real gap, in order of likelihood: (1) the other deployment sells into the
same pixel — check `event_source_url` on the Purchase rows in Events Manager; (2) the range
or time zone differs (set the ad account to Asia/Dhaka and compare per day); (3) test
events / a GTM Meta Purchase tag without `meta_event_id`; (4) cancelled orders Meta still
counts. Only after 1–3 are excluded is it a real tracking bug.

## 25 · Full-site audit: ek dead admin link, ek search-index bug, ar config drift (2026-12-26)

"Full website ta check kore dekho kono issue ache kina" — so the pass was whole-repo, not one
page: 49 pages and 94 API routes were resolved against the filesystem, every `fetch`/`afetch`
call was matched to the HTTP methods its route file actually exports, every admin API route was
checked for a permission guard, every `"use client"` file was checked for server-only imports
(and the reverse), plus XSS sinks, SQL, CSRF/origin rules, env drift and the deploy stack.
Nine defects were found and fixed (§1–§7); what could not be executed in this environment, and
what must be run on the real box, is stated at the end.

### 1. `/admin/backup` was a 404 — the sidebar linked to a screen that did not exist

`components/admin-sidebar.tsx` has carried `{ href: "/admin/backup" }` while no page or API
existed, so the one link a shop owner would reach for before a risky change was a dead end.
New:

- `app/admin/(panel)/backup/page.tsx` + `client.tsx` — lists existing snapshots (name, size,
  age), **Create**, **Download**, **Delete**, **Restore**, keeps the last `KEEP_DEFAULT`, and
  shows the cron line. Restore requires typing `RESTORE` because it overwrites the live
  database; creating is capped at 6 per 5 minutes per admin.
- `app/api/admin/backup/route.ts` — `create | restore | prune`; `app/api/admin/backup/download/route.ts`
  — streams the file with `Content-Disposition`, `no-store`, and a `resolveBackup()` path guard
  so `?id=../../.env` cannot escape the backup folder.
- Both are **SUPER_ADMIN only** (`requireAdmin(…, "settings")` and then an explicit
  `role === "SUPER_ADMIN"` check), not "anyone with dashboard access" — a restore truncates
  every table, and a dump is every customer's PII.
- The screen says plainly that on Vercel the filesystem is ephemeral: snapshots there survive
  until the next deploy and no longer. Download them, or run the cron on the VPS.

Why the link could have stayed dead even after this fix: `.gitignore` had an **unanchored**
`backup/` line, which matches any directory named `backup` at any depth — including
`app/admin/(panel)/backup/` and `app/api/admin/backup/`. The screen worked on the machine that
created it and was simply never committed; on the server the route stayed a 404. The pattern is
now `/backup/` + `/backups` (data folders at the repo root only), and `git status` lists the new
files, which is how the problem was caught.

### 2. …and on the VPS the backups were being deleted by every redeploy

`deploy/docker-compose.vps.yml` mounted only `uploads:`. Backup files live at `/app/backups`
(`BACKUP_DIR`, default `./backups`), which sat inside the container layer — `docker compose up
--build` recreates the container and takes every snapshot with it. So the disaster-recovery
tool was storing its disaster recovery inside the thing that gets replaced. Fixed in three
places, because a named volume alone is not enough:

- compose: `backups:/app/backups` + the volume declaration;
- `Dockerfile`: `mkdir -p /app/backups` before `chown`, so a **new** volume inherits uid 1001;
- `docker-entrypoint.sh`: `chown` on `/app/backups` next to the existing `uploads` fix, because
  an **existing** deployment's new volume is created root-owned and "Create backup" would then
  answer EACCES — the same class of bug the entrypoint was written for.
- `deploy/README-VPS.md`: a short table of what is in `pgdata` / `uploads` / `backups` and the
  `docker compose cp` line to get a copy off the box.

### 3. robots.txt and sitemap.xml pointed at `http://localhost:3000`

`app/robots.ts` and `app/sitemap.ts` were the only two of nineteen files whose fallback was
localhost instead of the real domain. With `NEXT_PUBLIC_SITE_URL` unset — or set to an empty
string, which a dashboard field happily stores — the site published
`Sitemap: http://localhost:3000/sitemap.xml`, and every URL in the sitemap was localhost. The
shop looked perfect in a browser while Google was told the catalogue lives on the owner's
laptop. There is now one `siteBase()` in `lib/seo.ts` (fallback
`https://sinzooffcial.com`, blank = unset, trailing slashes stripped, scheme added when
missing) used by both, pinned by `tests/site-base.test.cjs`.

**Confirmed live, not theoretical.** Fetched while auditing:

```
$ curl https://sinzooffcial.com/robots.txt
User-Agent: *
Allow: /
Disallow: /admin …
Sitemap: http://localhost:3000/sitemap.xml          ← what Google reads today
```

…while `https://sinzooffcial.com/sitemap.xml` lists the correct `https://sinzooffcial.com/…`
URLs. Two files, same env var, different answers — because `sitemap.ts` declares
`dynamic = "force-dynamic"` and `robots.ts` did not, so robots.txt was **baked at build time**
inside the Docker image (the Dockerfile deliberately passes no `NEXT_PUBLIC_*` build args) and
kept serving the build-time localhost forever. `robots.ts` is now `force-dynamic` as well, so
the origin is read from the runtime environment and cannot be frozen into an image again.

### 4. `/invoice/<code>` was indexable

`/order/success` had `robots: { index: false }`; the invoice page — which prints the buyer's
name, phone, address and line items once the phone is entered — had no directive, and
`robots.ts` disallowed only `/admin`, `/api`, `/checkout`, `/cart`. A URL alone identifies the
order, so it may not appear as a search snippet. Added `robots: { index: false, follow: false }`
to the page and `/order/`, `/invoice/`, `/account` to the disallow list.

### 5. Turnstile: right secret, wrong env name — and a lockout path

`lib/settings.ts` read `TURNSTILE_SITE_KEY` while the deployment sets
`NEXT_TURNSTILE_SITE_KEY`, so the widget never rendered while the **secret** was found and
enforced: the admin login answered "security check failed" to every attempt, with no widget on
screen to satisfy. Now every spelling is accepted (`TURNSTILE_*`, `NEXT_TURNSTILE_*`,
`NEXT_PUBLIC_TURNSTILE_*`), and `lib/turnstile.ts` fails **open with a warning** when a secret
exists but no site key does — a half-configured install must not brick the panel, because the
browser has no way to produce a token when the widget cannot render.

### 6. `/api/account/update` had no rate limit

It is the only authenticated storefront mutation, and its password branch runs
`bcrypt.compare` + `bcrypt.hash` (~10 rounds each). A logged-in session could grind the CPU or
guess a password at full speed. Now 20 requests / 10 minutes per **customer id** (not per IP,
so one shared campus/NAT address does not punish the rest of the shop).

### 7. Small ones, same pass

- A `seo.siteUrl`/`NEXT_PUBLIC_SITE_URL` ending in `/` produced `https://…com//products/slug`
  in the review-request SMS and the back-in-stock SMS. Normalised (`lib/review-request.ts`,
  `lib/waitlist.ts`).
- `.env.example` documented a WhatsApp linked-device bridge as **"REQUIRED in production"**
  (`WA_BRIDGE_KEY`/`WA_BRIDGE_PORT`/`WA_WORKER_KEY`, `/api/wa/*`, `scripts/wa-worker.js`) —
  none of it exists in the code any more, and no file reads those keys. Replaced with a note;
  added the keys that *are* read but were undocumented: `TURNSTILE_*`, `GOOGLE_CLIENT_*`,
  `FRAUD_API_ALLOWLIST`, `BACKUP_DIR`.

### Verified clean (so nobody re-reports them)

- **Routes:** every `fetch("/api/…")` call matches an existing route *and* an exported method
  (the audit's own false positives — `orders/[id]/fraudcheck`, `push` — were checked by hand
  and are real).
- **Authorization:** every `app/api/admin/**` route is permission-guarded except the five that
  must not be (`login`, `login/2fa`, `logout`, `forgot-password`, `reset-password`). The CSV
  export picks its permission per `type` and neutralises formula injection.
- **Client/server boundary:** zero `"use client"` files importing `lib/db`/`lib/auth`/`fs`, zero
  files using hooks without the directive.
- **Secrets in HTML:** the `#sz-cfg` blob comes from `publicSettings()`, a whitelist — access
  tokens, courier secret and Google secret never reach a browser. `/api/public-config` exposes
  one key.
- **XSS / SQL:** no user data reaches `dangerouslySetInnerHTML` (the size chart is sanitised
  server-side), no `eval`, no interpolated SQL from request data.
- `npm run test:unit` **482/482**, `npm run test:touch` **55/0**, `tsc --noEmit` unchanged at
  the 29 pre-existing Prisma errors.

### Deployment check against the real Vercel project (read-only)

Pulled the project's environment-variable names and the deployment for `f347cc6` (values not
read — they are marked sensitive):

- **The Turnstile diagnosis is exact.** Production has `NEXT_TURNSTILE_SITE_KEY` +
  `TURNSTILE_SECRET_KEY` and no `TURNSTILE_SITE_KEY` — the widget could never render while the
  secret was enforced (§5). Both are runtime-only, which is fine: the server reads them per
  request. They are set for **production only**, so admin login on a preview URL is unguarded
  by design (preview is SSO-protected).
- **No `CRON_SECRET`, and the project has no crons** (`crons: []`, no `vercel.json` in the
  repo). `isRecoveryCron()` fails closed, so nothing calls
  `/api/admin/abandoned-recover` on Vercel: the “automatic recovery” switch in Admin →
  Marketing does nothing on that deployment. It has to run on the VPS
  (`docker compose --profile recovery up -d recovery`) **or** be scheduled from Vercel with a
  ≥32-character `CRON_SECRET`. Deliberately not added here — turning it on in both places
  would send every abandonment e-mail twice.
- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` are absent, so “Continue with Google” is hidden
  on the live site (phone login still works). `META_TEST_EVENT_CODE` is present in
  **production**: check in Admin → Settings → Tracking that it is empty, or every Purchase is
  routed to Events Manager → Test Events instead of the real dataset.
- The preview build for `f347cc6` finished **READY**, i.e. the whole tree — the new backup page
  and both API routes included — compiles in a real `next build`; that covers the build gap
  below.

### Not verified here — please run on the real box

This sandbox has no database and cannot run `prisma generate` (offline), so `npm run build`
locally, `scripts/smoke.js` and `api-regressions` were **not** executed. The build side is
covered by the Vercel preview above (READY); the database side is not — run `npm run check`
plus a smoke on the VPS. And the backup screen has only been type-checked against a real
database: click **Create** once on a live deployment (expect a file in `/app/backups` and a row
in the list) before trusting it with a restore, and keep `deploy/backup` (pg_dump) as the
independent copy.

## 26 · Admin orders: CID tap-to-copy (2026-12-27)

Owner (mobile screenshot, ORD-1335): "Cid copy button deo." The consignment id was a static
badge — `CID 339106205` — and that is exactly the value you retype into the Steadfast portal to
find a parcel. On a phone a 9-digit string inside a pill cannot be selected without zooming in
and dragging handles, so the one thing an admin does with that number was the hardest thing on
the screen.

- `app/admin/(panel)/orders/client.tsx` — the badge is a `<button type="button">` with a small
  copy glyph; tapping it copies the **bare id** (`339106205`, not `CID 339106205`) and shows the
  same toast the phone-number copy already used. `preventDefault` + `stopPropagation`, so the
  tap never also opens the order card underneath it. `aria-label`/`title` name the courier and
  the value for screen readers.
- Order detail page — the same chip next to "Steadfast · in review" (`🚚 Steadfast 339106205`)
  is now tap-to-copy too, reusing that page's existing "… copied." status line.
- `app/admin/admin.css` — the badge keeps its exact look (soft accent pill) but gets
  `cursor: pointer`, a pressed state, and `:focus-visible` ring; no min-height bump, so the head
  row does not reflow on the 360px screenshot width.
- `scripts/touch-audit.mjs` — three new rules (55 → **58**): the badge must be a copy button, the
  tap must not open the card, and the copied string must be the bare id.

Verified: unit 482/482, touch-audit 58/0, `tsc` unchanged at the 29 Prisma-client errors.

## 27 · Order filters that actually filter: product, size, payment, zone, dates — plus a floating button (2026-12-27)

Owner's question, from the Orders screen: "order filter aro better use er jonno ki ki kora jay?
Like product onujay order filter and size onujay order filter etc. Floating filter button."

The honest answer had to start with the bug behind the question. The page said it out loud:

> Showing 1–50 of 306 orders · page 1 of 7. Payment, date and zone filters apply to this page only.

Only the **tab** was part of the query. Payment / date / zone / search ran in the browser on the
50 rows already on screen, so "Paid + last 7 days" answered with an empty page while matching
orders sat on page 3, and the tab badges (306, 4, 251…) ignored every filter. Asking for a
product filter on top of that would have been a third layer of the same mistake — you cannot
filter 306 orders by product in the browser when you only have 50 of them.

### What is server-side now (`lib/order-filters.ts`, new)

One pure module turns the URL into a Prisma `where`, so the heading count, the tab badges, the
pager, the empty state and the CSV all describe the same query:

- **Product** — `?product=<id>`, `items: { some: { productId } }`, i.e. any line of the order,
  not just the first. The picker lists only products that appear in an order.
- **Size** — `?size=M`. Matched on the stored label (`OrderItem.variant` is always
  `size · color`, lib/checkout-items.ts): `variant = "M"` or `variant startsWith "M · "`
  (plus the legacy `" / "` separator). Deliberately not a variantId join: `OrderItem` has no
  relation to `ProductVariant` (the label is the historical record), so an order whose variant
  row was deleted or renamed still filters correctly. The separator is part of the pattern, so
  "L" can never match "XL".
- **Payment, delivery zone, date range** — the three that used to be page-only. The date presets
  are rolling Dhaka-day windows that **include today** ("last 7 days" = today + 6), plus a
  **custom** `?range=custom&from=&to=` range through `dhakaMidnight()` (store calendar, not the
  server's UTC clock).
- **Search** — `?q=` now reaches all 306 orders: every term must match somewhere (code, name,
  phone, CID, item title, variant), so "sadia 017" narrows instead of widening.
- Garbage in the URL is "no filter", never a 500. `?product=` is new, so nothing in the wild has
  ever sent a bad value — but the guard went in with it: `?product=99999999999999` is past the
  int4 ceiling of the id column, and Postgres answers such a bind with "value out of range for
  type integer" (Prisma P2033), which would have turned the list into a 500 for anyone who
  edited the URL. Now it is ignored like any other junk.

### What the screen does with it

- **Phone: a floating "Filters" button** (bottom-right, above the admin dock) with a count badge,
  opening a bottom sheet — the panel no longer pushes the list down, and the thumb reaches it.
  The sheet and the desktop panel render **one** field definition, so a filter cannot exist in
  one and be missing in the other. Escape closes it, the page behind does not scroll.
- **Draft + Apply**: changing five selects is one navigation, not five. Search is the exception —
  it navigates on a 350 ms debounce, because a search box that needs a button feels broken.
- **Chips**: every active filter is a removable chip (`Size M ×`, `Vintage Light Blue boxy fit ×`,
  `1 → 5 Dec ×`) plus "Clear all", so the state is readable at a glance instead of hidden inside
  a collapsed panel.
- **Tab badges respect the filters** ("if I switched to Delivered, how many would I see"), and
  tab/pager links carry the filters along.
- **Export CSV follows the filters** (`Export filtered CSV`, filename `orders-filtered-….csv`).
  The tab is deliberately *not* applied: an export that silently shrank to "Confirmed" is how an
  accounting total goes missing.

### Verification

`tests/order-filters.test.cjs` (new, 9 tests): junk URLs, product/size clauses, Dhaka day
boundaries for every preset, custom range inclusivity + backwards ranges, multi-term search,
URL round-trip, size ordering. `tests/orders-layout.test.cjs` was rewritten for the new
behaviour — the harness now renders with `filters/products/sizes` and asserts that a filter
change produces exactly **one** navigation, that chips drop only themselves, and that the phone
sheet exists with the same fields (26 tests). `tests/dhaka-time.test.cjs` follows the date maths
to its new home. Unit **492/492**, touch-audit **63/0** (5 new rules), typecheck unchanged.

### Natural next steps (not done, so they stay decisions)

Sort (newest / biggest / oldest), saved views ("My Monday queue"), filter by courier status
(not sent / in review / returned), by risk level, and "size M **and** product X" as one chip
today, two matches tomorrow if a shop ever needs OR semantics.

## 28 · 1-pack / 3-pack: the combo tier becomes something you can actually buy (2026-12-28)

The shop has been able to *price* quantity combos for a while — `product.comboOffers` like
`[{"qty":3,"total":2300}]`, enforced server-side by `lib/combo.ts` → `lib/checkout-items.ts`.
What it could not do was *sell* one: the product page printed the tiers as read-only chips
("3 ta ৳2300 · save ৳400") and left the customer to tap `+` three times and edit the colour
selector twice, hoping the cart would notice. The screenshots the owner sent show the shape the
shop wants: a **1-pack / 3-pack switch**, each item's colour picked inside the offer, added in
one tap, with a per-unit price and a free-delivery nudge.

### What is on the page now

- A **switch** (`role="radiogroup"`) with one radio per usable tier: `1-pack ৳1,200`,
  `3-pack ৳1,000 each · save ৳600`. A tier that is not cheaper than buying the same quantity one
  by one is dropped by `packOptions()` — the same rule `comboQuote()` already applies, so the
  page can never advertise a "deal" that costs more.
- Pick a multi-pack and **one slot appears per unit**, pre-filled with the variant being viewed
  and then the next in-stock variants, preferring a different colour where one exists. Every slot
  is a normal `<select>` of `Colour · Size`, with sold-out variants disabled and labelled
  "— sold out" (preorder products ignore stock, as everywhere else).
- The summary line is **the price checkout will charge**, not the tier in isolation: packs price
  as `min(Σ chosen variant prices, tier total)` (`packPayTotal`, mirroring
  `buildCheckoutItems`), so filling the pack with cheaper variants cannot produce a cart that is
  cheaper than the button said.
- **Free-delivery nudge** from the shop's own `shipping.freeAt`: "Ei pack e free delivery ✓" only
  when this pack actually crosses the threshold, otherwise "Ar ৳X lagbe free delivery er jonno".
- **One tap** ("Add 3 to cart · ৳3,000") adds every slot; the cart merges identical variants, and
  "Buy now" adds the whole pack before it navigates to checkout.
- Validation is loud, never partial: an empty slot, a sold-out variant, more units than a variant
  has in stock, or more than the product's own stock toasts the reason and adds **nothing**
  (checkout applies exactly the same two stock caps, so this cannot fail one screen later).

### 2-pack, 3-pack, and whatever comes next

The pack size is not a feature flag — it is the tier. `comboOffers` row `{"qty":2,"total":2200}`
produces a **2-pack** radio with two slots, `{"qty":3,"total":3000}` produces a **3-pack**, and
both can live on the same product, so the switch reads `1-pack · 2-pack · 3-pack`. Nothing in
`lib/packs.ts` knows the number 3; `PACK_QTY` does not exist. Cart pricing follows the same
"best reachable tier" rule the cart already used for quantity combos, so a 2-pack of ৳1,200 tees
lands at ৳2,200 (`save ৳200`) and three land at ৳3,000 (`save ৳600`) — including when the shopper
starts from a 2-pack and adds one more item to the cart.

Admin: `+ 2-pack` / `+ 3-pack` buttons next to `+ Add tier` add the row with the quantity already
filled in (disabled when that tier exists), because typing `2` into an empty qty box and having
nothing appear is how a shop owner concludes "the feature is broken".

### Why the quantity stepper disappears on these products

With a pack switch present, the `−/+` stepper is hidden: quantity is now owned by the switch, and
two controls that both claim to set the quantity is how a customer ends up with 5 items while
believing they chose 3. Products with no usable tier keep the old stepper, unchanged.

### Verification

`lib/packs.ts` is pure (no React, no DB), so `tests/packs.test.cjs` (new, 6 tests) asserts the
pricing rule (`min` of variants and tier, never above base), pre-fill order (viewed variant →
other colours → the rest; duplicates allowed), every refusal path, and both stock caps.
Touch-audit grew 7 rules (radiogroup semantics, one-tap add of every slot, refusal instead of a
partial add, button total = cart maths, sold-out options disabled, stepper steps aside, buy-now
adds first). Unit **499/499**, touch-audit **72/0**, typecheck unchanged (30 pre-existing
`@prisma/client` errors, none in the new files).

Admin copy under Products → Combo offer now says what the tiers render as, so the next person
who types `3, 2300` knows they are building a switch, not a badge.

### Not done, on purpose

An all-one-colour shortcut ("3 × Black"), a per-slot size guide, and a "mix any 3 across
products" bundle (the cross-product `bundles` table already prices those) are still decisions,
not code.

## 29 · "Any 2 items ৳200 off / any 3 items ৳400 off" — the rule existed, nobody could see it (2026-12-28)

`combo.deptTiers` (`[{qty:2,discount:200},{qty:3,discount:400}]`) has been enforced for a while:
`cartComboQuote` and `buildCheckoutItems` count the **units of combo-department products** in the
cart and subtract the best reachable discount, so "any 2 products" and "any 3 products" already
priced correctly at checkout. What did not exist was a single pixel telling the shopper. A rule
that only appears as `−৳200` on the invoice is not an offer; it is a surprise.

### What is on the page now

- **Cart drawer**: a strip above the items — "Ar **1** ta item add korle **৳400** off (any 3
  items)" with a progress bar, or "৳200 combo discount applied ✓" when the top tier is reached.
  It is computed by `deptProgress()` — the same pure module checkout uses — so the drawer can
  never promise a discount the order will not give.
- **Cart page**: the same sentence above the totals, alongside the existing "Combo offer" row.
- **Product page**: on a combo-department product, a "Mix & match — any 2 items ৳200 off · any 3
  items ৳400 off" block under the pack switch, plus how many more items the cart needs. It is
  shown **only** on eligible products, because the offer does not apply anywhere else.
- **Admin → Combo Bundles**: the rule is now titled "Any N items → ৳ off (mix any products)",
  explains that two of the *same* product count as two, that the best reachable tier wins (tiers
  do not add up), and has `+ any 2 items` / `+ any 3 items` buttons instead of an empty qty box.

### The one thing to configure carefully

The any-N discount is applied **on top of** a product's own quantity combo (a 2-pack of ৳1,200
tees at ৳2,200 plus "any 2 items ৳200 off" lands at ৳2,000). That is deliberate double-dipping
and it is how the checkout has always worked — but if that is too generous, set the any-N
discount with that in mind rather than expecting the two to cap each other.

### Verification

`lib/combo.ts` grew `deptProgress()` (pure: units, applied, next, need) and its edge cases live in
`tests/combo.test.cjs`: 0→1→2→3→4→past-the-last-tier, a junk tier that pays less than a cheaper
one is never advertised as "next", junk input never yields NaN, and a same-product pair counts
toward the offer while a non-combo line does not. Unit **501/501**, touch-audit **78/0** (6 new
rules: the drawer nudge comes from `deptProgress`, counts only `comboEligible` lines, names the
next amount and count, the cart page reads the same public config, the product page gates on
`comboEligible`, and admin keeps one-tap rows). Typecheck unchanged.

## 30 · Fraud check + mail: 4 gaps closed — port 465, a real test button, MAIL logs, and tests (2026-12-26)

Four things were audited and then fixed. All four were code-level gaps, not settings mistakes.

### 1. Gmail on port 465 could not send at all

`lib/notify.ts` and `lib/campaign.ts` both read `secure` straight from the settings row. Gmail's
implicit-TLS port is 465, which *requires* `secure: true`; with `secure: false` nodemailer opens
plaintext on 465 and the handshake dies. Port 587 needs `secure: false` in exactly the same way.
So the transport now decides from the port and keeps `cfg.secure: true` as an opt-in override:

```ts
const port = Number(cfg.port) || 587;
secure: port === 465 || cfg.secure === true
```

587 and 465 both work now, whatever the saved row says. `lib/campaign.ts` uses the same rule in
`transportFor()` so campaign blasts do not quietly fail where transactional mail succeeds.

### 2. "SMTP save hoyeche" was untestable

`lib/mailer.ts` grew `sendTestMail(to)`: it runs `transport.verify()` **first** and only then sends,
returning `{ ok, transport, stage, error }`. That split matters — a wrong Gmail app password fails at
`verify`, which is a different fix from a message that verifies but bounces.

Exposed as `POST /api/admin/notifications/test-mail` with `{ to }`, gated by `requirePerm("settings")`,
rate-limited per address (5 / 60s), and the recipient is regex-validated. Settings → Notifications →
SMTP card has an inline "Send test email" input + button, with a hint to check Admin → Logs on failure.

### 3. Mail failures were invisible

Admin → Logs → **MAIL** now receives:

- `SMTP send failed` — ERROR, with host, port, secure flag and the real nodemailer error
- `Order confirmation email skipped — SMTP not configured` / `…status email skipped…` — WARN, with
  the order code, so a customer "I got no email" ticket is answerable in one screen
- `SMTP test email sent` / verify + send failures from the new button

`lib/mailer.ts` logs through a local `logMail()` helper that dynamically imports `@/lib/logs`, so the
password-reset tests that run without a Prisma client keep working.

### 4. `lib/risk.ts` had zero tests

`tests/fraud-risk.test.cjs` — 8 tests against an in-memory db mock: velocity IP auto-blacklist,
phone velocity, the 1h phone cap, cancel/return counts, `new-phone`, PHONE/IP/ADDRESS blacklist hits,
and CRITICAL ⇒ blockable. Writing them surfaced one real bug: a shared or local-network IP used to
carry the flag `blacklisted-ip (ignored: shared/local ip)`, and any `startsWith("blacklisted")` check
therefore treated a harmless VPS/office IP as a real blacklist hit. It is now
`ip-blacklist-ignored: shared/local ip` and is never CRITICAL; a real public IP hit is still
`blacklisted-ip` → CRITICAL.

`tests/mail-smtp.test.cjs` — 7 tests with a fake nodemailer covering the port→secure rule on both
587 and 465, the `cfg.secure: true` override, and `sendTestMail` reporting `stage: "verify"` versus
`stage: "send"`.

### Verification

Unit **516/516**, touch-audit **78/0**, typecheck unchanged (the ~30 `@prisma/client` errors are
pre-existing and come from the sandbox never running `prisma generate`).

Real delivery still cannot be proven from here — SMTP is not reachable from the build sandbox. On the
live server: save SMTP, click **Send test email**, and if it fails open **Admin → Logs → MAIL**. A
`stage: "verify"` error with `535-5.7.8` means the Gmail app password is wrong, not the port.

## 31 · Order tracking now shows what Steadfast actually says — status *and* the trail (2026-12-26)

"SteadFast theke parcel er status niye seta website a dekhate hobe" — the page already had a live
card, but for most parcels it showed one word and an empty timeline, because the shop only ever
called the endpoints that answer with one word.

### The trail was never fetched

`/status_by_cid`, `/status_by_invoice` and `/status_by_trackingcode` each return
`{ delivery_status: "in_transit" }` and nothing else. The milestones live at
`GET /trackings_by_invoice/{invoice}` — and our invoice *is* the order code we send at booking.
So the tracking page asked a question the courier does not answer there, then printed the honest
result: "In Transit", no steps.

`lib/steadfast.ts` now has `trackingsByInvoice()`, `statusByInvoice()` and
`statusWithReturnByConsignment()`, all sharing one `courierGet()` helper. `readLiveStatus()`
learned the `{ tracking: [{ text, created_at }] }` shape (and the bare array some builds return),
so a step reads "Parcel received at Dhanmondi hub." instead of nothing.

Two side effects worth naming:

- A parcel **booked by hand** in the Steadfast dashboard now tracks too. It has no consignment ID
  here, but the invoice lookup works by order code, so the site can still show its status.
- A **returning** parcel reports how far back it has come. `…_return_received` is the only signal
  that the goods are physically in the shop again, so that is the one that restores stock.

### One place decides what a status means

`lib/courier-tracking.ts` (new) is now the only module that reads a courier status or writes one
onto an order:

- `liveForOrder()` — status word, then trail by invoice, 60-second cache per order, and the stored
  snapshot as fallback. It never guesses a courier account: a booking record that disagrees with
  the order label shows the last stored status instead of a stranger's parcel.
- `syncOrderCourier()` — `delivered` / `partial_delivered` goes through `updateOrder(...,
  status: "DELIVERED", paymentStatus: "PAID")`, i.e. the atomic stock path, never a bare
  `db.update`. `…_return_received` → `RETURNED`, which puts the stock back. Everything else is
  stored. Customer email fires once, on the real transition (`shipped` on pick-up/transit,
  `rider` on out-for-delivery) — it used to say "rider assigned" the moment the parcel was picked
  up, which was simply untrue.
- `syncOpenCourierOrders()` — the batch: 10 parcels, rotating through open parcels with a cursor
  in `Setting[security.courier-sync.cursor]`, own deployment channel only, and one broken parcel
  is counted instead of aborting the run.

The snapshot is stored inside the existing `Order.courierTracking` JSON under `szLive`, next to
the booking payload — **no schema change**, because a tracking page must never be the reason a
production deploy fails to boot.

### Statuses that used to read wrong

`mapSteadfastStatus()` covered `delivered`, `hold`, `in_review` and a generic
`endsWith("approval_pending")` catch-all. Corrected and extended:

| Courier says | Used to read | Now reads |
| --- | --- | --- |
| `delivered_approval_pending` | "Processing (Approval Pending)" | "Delivered — awaiting courier confirmation" |
| `cancelled_approval_pending` | "Processing (Approval Pending)" | "Cancelled — awaiting courier confirmation" |
| `unknown_approval_pending` | "Processing (Approval Pending)" | "Outcome not confirmed yet" |
| `cancelled_return_received` | "Cancelled return received" | "Returned — parcel back at the shop" |
| `cancelled_return_rider_assigned` | "Cancelled return rider assigned" | "Return rider assigned" |
| `exceptional` | "Exceptional" | "Exception at courier — contact support" |
| `out_for_delivery` | "Out for delivery" (fallback) | "Out for Delivery", rail step 3 |

`courierPhase()` maps the same words onto the rail the storefront draws: **Booked → Picked up →
In transit → Delivered**, or the cancelled / coming-back branches. A word we do not recognise
draws no rail at all — a wrong dot is worse than no dot.

### On the website

The live card now shows the rail, "N steps from the courier", and the full timeline (oldest first,
newest marked). A stored answer keeps the last real trail and says "Last recorded status" — it is
never called live. The phone-number lookup (most shoppers look themselves up by mobile) gets the
same card as the order-code lookup; before it showed only a label.

Admin: the order page has a **Parcel trail** disclosure (the same list the customer sees) and the
orders list has **🔄 Sync courier**, which confirms first and then reports what changed.

### Scheduling

- `GET /api/cron/courier-sync` — `Authorization: Bearer CRON_SECRET` only (shared with the
  recovery worker, now in `lib/cron-auth.ts`); a browser session cannot reach it.
- `POST /api/admin/courier-sync` — the admin button, orders permission, 6 runs/minute per user.
- `npm run courier:worker` (10-minute poll) or `npm run courier:sync` from system cron.

Without a scheduler the site still shows live status on every `/track` read, but the stored
status, the emails, the courier report and the automatic DELIVERED/RETURNED stock movement only
move when someone presses a button.

### Verification

Unit **527/527** (`tests/courier-tracking.test.cjs` is 11 new tests: every documented status, all
trail shapes, no customer data in the output, status+trail merge, stored fallback, the
DELIVERED/RETURNED writes going through `updateOrder`, one email per real transition, cursor
rotation, cron-vs-admin auth), touch-audit **84/0** (6 new rules: phase from the server, stored is
never "live", two endpoints merged in one place, delivered goes through `updateOrder`, the sync
button confirms, the order page shows the trail), typecheck unchanged (~30 pre-existing
`@prisma/client` errors).

Real Steadfast delivery cannot be proven from the build sandbox — the courier is unreachable
there. On the server: open an order with a consignment → **Refresh courier status** → the trail
should appear, and a delivered parcel should flip to DELIVERED (stock minus) on its own.

### 31a · The worker has to exist in the image, not just in the repo (2026-12-26)

`scripts/courier-worker.js` was written and tested, and the Dockerfile copies scripts one by one
(`ensure-db.js`, `abandoned-worker.js`) — it did not copy this one. The failure mode is nasty and
quiet: the image builds, the shop serves, `/track` shows live status, and only the scheduler
answers `ENOENT` at run time, on the server, days later.

- `Dockerfile` — runner stage now copies `scripts/courier-worker.js` too.
- `docker-compose.yml` — an optional `courier` service (same image, `command: node
  scripts/courier-worker.js`, 128 MB cap, `COURIER_SYNC_API_URL=http://app:3000/...`). It is behind
  `profiles: ["courier"]`, so a plain `docker compose up` never starts it and a missing
  `CRON_SECRET` cannot leave a restarting container next to the shop. Turn it on with
  `docker compose --profile courier up -d --build`.
- `docs/courier-tracking.md` — the VPS section now says plainly that the server needs this, with
  four ways to run it and a note that the `app` service publishes no host port (so a host cron
  hitting `127.0.0.1:3000` would silently reach nothing).
- `tests/courier-tracking.test.cjs` — one static test: the worker is `COPY`d in the image, the
  compose service exists with its profile/command/env, the worker refuses a weak secret, and
  `npm run courier:sync|courier:worker` both exist. That is the regression guard for exactly this
  class of "works here, missing there" bug.

Unit **528/528**, touch-audit **84/0**.

## 32 · "Ads Manager shows more purchases than the website" — the half the server can prove (2026-12-26)

First the code answer, because it rules the usual suspects out: **one order sends exactly one Meta
Purchase.** The browser pixel (`app/order/success/tracker.tsx`) and the server CAPI
(`sendOrderPurchase` → `sendCapi`) both use the **order code** as `event_id`, so Meta dedupes them
into one. `/track` sends no conversion, an admin status change sends none, and
`POST /api/track/event` refuses `Purchase` outright. A refresh cannot refire the pixel —
`sessionStorage` plus the stripped `eid` — and even if it did, the identical id would be deduped.

So the extra number comes from outside that path. Two of those causes are now measurable in the
panel, and one of them is now impossible.

### Closed: a test checkout cannot become a live conversion any more

`lib/meta-guard.ts` (new) decides whether a request may reach the Meta pixel at all:

- blocked: `localhost`, `127.0.0.1`, `[::1]`, `0.0.0.0`, `host.docker.internal`, `app` (compose
  service), `*.local|.localhost|.internal|.test|.invalid|.lan`, and real private IPv4 ranges —
  plus **anything** when `VERCEL_ENV=preview`
- never blocked: a custom domain, a public IP, a `*.vercel.app` **production** host

`sendOrderPurchase()` checks it *before* the delivery claim, logs
`skipped: non-production host (…) — Meta Purchase not sent` as a `trackingEvent` row and returns
`{ skipped: true, reason }`. `app/api/checkout/route.ts` passes the request host. The thank-you page
computes the same reason from its own host and hands `pixelBlocked` to `PurchaseTracker`, which then
suppresses the pixel half — necessary, because a blocked server send leaves no delivery row, and the
page would otherwise fall back to the legacy `eid` and fire the very event the server just refused.

A dotted-IPv4-only check matters here: `10.example.com` is a real domain, not a private address
(`tests/meta-purchase-guard.test.cjs` covers that, and a real visitor still sending exactly one
Purchase keyed by the order code).

### Sharper: the panel now separates "we sent too much" from "someone else sent it"

Admin → Tracking → Ads vs Site:

- **Blocked (test host)** card — how many sends the server refused in this range, with the host in
  the log row. A test checkout is now visible there and nowhere else.
- Warns when a **Meta Test Event Code** is set, because every Purchase is then routed to Test Events
  and is not counted in Ads Manager at all — the number being compared is not the live one.

### The remaining causes, each with a check (docs/ads-vs-site-purchases.md)

1. Another deployment/site selling into the same pixel → `event_source_url` host in Events Manager
2. A GTM Meta Purchase tag using `event_id` instead of `meta_event_id` → open the container
3. Test Event Code set → clear it
4. The "Send Test Event" button without a code → unmatched ids in the panel
5. Legacy orders (pixel used `eid`, server used the code) → "pixel-only ids" in the panel
6. Meta's own attribution: ad time zone, cancelled orders still counted

Unit **533/533** (5 new: host classification incl. the `10.example.com` trap, the preview-deployment
case, a blocked send touching no claim and calling no CAPI, a real visitor still sending one
Purchase, and the wiring of guard → checkout/success page/tracker/panel), touch-audit **84/0**.
