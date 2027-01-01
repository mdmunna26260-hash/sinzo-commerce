/* Shared image-variant helpers — used by every storefront surface.
   /uploads/seed/x.jpg   → /uploads/seed/x-{w}.webp   (pre-generated)
   /api/media/{id}       → /api/media/{id}/w{w}        (on-the-fly variant)
   Tolerates cache-buster query strings (?v=…) on both URL kinds. */
import { variantKey } from "@/lib/variant-key";
const MEDIA_RE = /^(\/api\/media\/([a-z0-9]+))(\?.*)?$/i;

export function imgSrc(url: string | undefined | null, w: number): string {
  if (!url) return "";
  const m = url.match(MEDIA_RE);
  if (m) return `/api/media/${m[2]}/${variantKey(w)}${m[3] || ""}`;
  if (/\/uploads\/seed\/[^?]*\.jpg/i.test(url)) return url.replace(/\.jpg(\?.*)?$/i, `-${w}.webp$1`);
  /* /hero/*.jpg — the homepage hero banners ship as static originals plus pre-generated
     WebP variants (public/hero/x-{w}.webp), so phones fetch a ~600-800px file instead
     of the full-size banner (big LCP win, same pattern as the seed images). */
  if (/\/hero\/[^?]*\.jpg/i.test(url)) return url.replace(/\.jpg(\?.*)?$/i, `-${w}.webp$1`);
  return url;
}
export function imgSrcSet(url: string | undefined | null, ws: number[]): string | undefined {
  if (!url) return undefined;
  const m = url.match(MEDIA_RE);
  if (m) return ws.map((w) => `/api/media/${m[2]}/${variantKey(w)}${m[3] || ""} ${w}w`).join(", ");
  if (/\/uploads\/seed\/[^?]*\.jpg/i.test(url)) {
    // .jpg(?query)? → -{w}.webp(?query) — the buster rides along on every candidate
    return ws.map((w) => `${url.replace(/\.jpg(\?.*)?$/i, `-${w}.webp$1`)} ${w}w`).join(", ");
  }
  if (/\/hero\/[^?]*\.jpg/i.test(url)) {
    return ws.map((w) => `${url.replace(/\.jpg(\?.*)?$/i, `-${w}.webp$1`)} ${w}w`).join(", ");
  }
  return undefined;
}

/* ---------------------------------------------------------------------------
   Placement rules — ONE place that decides how many pixels each surface shows.

   Without `sizes` a browser assumes the image spans the FULL viewport and picks
   the largest candidate: a 190px card was downloading a 1200px file (measured
   7-8x over-fetch on /products at 390px). Every <img> in the storefront now
   declares its rendered width and offers only the rungs it can actually use.

   The numbers mirror the real grid in globals.css:
     .shop-grid  2 cols (<900) · 3 cols (>=900) · 4 cols (>=1200) · 5 cols (>=1500)
     .pdp-gallery 72px thumbs + main column (1.1fr of the 1440px container)
   --------------------------------------------------------------------------- */
export const CONTAINER = "min(100vw, 1440px)";

/* PC density boost. On desktop the card and gallery get ~1.5x the rung their layout width
   alone would pick, so a 1x monitor receives a sharper file and a retina screen receives
   the next rung up. Phones keep the exact layout width (their screens are small, and
   bytes matter more than extra pixels). Costs extra bytes on PC only. */
export const PC_IMAGE_BOOST = 1.5;

/* product card / gallery slide inside a card */
export const CARD_WIDTHS = [200, 300, 400, 600, 800, 1000, 1200];
export const CARD_SIZES =
  `(max-width: 899px) calc(50vw - 22px), ` +
  `(max-width: 1199px) calc((${CONTAINER} - 320px) / 3 * ${PC_IMAGE_BOOST}), ` +
  `(max-width: 1499px) calc((${CONTAINER} - 340px) / 4 * ${PC_IMAGE_BOOST}), ` +
  `calc((${CONTAINER} - 350px) / 5 * ${PC_IMAGE_BOOST})`;

/* product detail page hero (mobile full-bleed, desktop gallery column) */
/* Hero rungs stop at 1000 on purpose: it is 2.5x on a 390px phone and ~1.6x on a desktop
   gallery column, so the 1200 rung (69KB median, 389KB on noisy sources) only added weight.
   w1200 stays in the ladder for the social/og share image, which is fetched once by crawlers. */
export const PDP_WIDTHS = [400, 600, 800, 1000];
export const PDP_SIZES = `(max-width: 899px) 100vw, calc((52vw - 120px) * 1.3)`;

/* The hero of one PDP is rendered by THREE places, and they have to agree candidate-for-candidate
   or the browser downloads one file for the preload and a *different* one for the <img> (which is
   the opposite of a preload — it is pure waste):
     1. app/products/[slug]/page.tsx   — <link rel="preload"> in the head (server-rendered)
     2. app/products/[slug]/client.tsx — desktop gallery, shown at >= 900px
     3. components/mobile-gallery.tsx  — swipe gallery, shown at <= 899px
   All three therefore read PDP_WIDTHS + PDP_SIZES from here. PDP_SIZES covers both galleries on
   purpose: its <= 899px branch is exactly the mobile gallery's `100vw`, and its other branch is
   the desktop gallery's column width. PDP_SRC_WIDTH is the plain `src` every one of them declares
   for browsers without srcset support — the preload's `href` has to mirror it for the same reason. */
export const PDP_SRC_WIDTH = 800;

/* small square/portrait thumbs: PDP strip (72px), mobile strip (56px), cart rows (100px),
   checkout lines (52px), order rows (38px), colour thumbnails (72px) */
export const THUMB_WIDTHS = [200, 300];
