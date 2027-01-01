const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const page = fs.readFileSync('app/products/page.tsx','utf8');
const layout = fs.readFileSync('app/products/shop-layout.tsx','utf8');
const filters = fs.readFileSync('components/filters.tsx','utf8');
const css = fs.readFileSync('app/globals.css','utf8');

test('category navigation retains counts and actual filtered destinations', () => {
  const pills = fs.readFileSync('components/cat-pills.tsx','utf8');
  assert.match(page, /<CatPills\b/);
  assert.match(page, /href: qpill\(c\.slug\)/);
  assert.match(page, /href: qpill\(undefined\)/);
  assert.match(page, /countMap\.get\(c\.id\)/);
  assert.match(pills, /className=\"cat-pills cat-pills-glide\"[\s\S]*aria-label=\"Product categories\"/);
  assert.match(pills, /onPointerDown=\{onPointerDown\}/);
  assert.match(pills, /onClickCapture=\{onClickCapture\}/);
  assert.match(pills, /aria-current=\{active \? "page" : undefined\}/);
  assert.match(css, /\.shop-wrap \.cat-pill\s*\{[^}]*min-height:\s*32px/s);
  assert.match(css, /\.shop-wrap \.cat-pill::before\s*\{[^}]*top:\s*-6px/s); // invisible 44px tap area
  assert.match(css, /\.shop-wrap \.cat-pill\s*\{[^}]*border-radius:\s*9999px/s);
});

test('filter and sort maintain URL state and accessible touch controls', () => {
  assert.match(layout, /aria-expanded=\{open\} aria-controls="shop-filter-drawer"/);
  assert.match(filters, /id="shop-filter-drawer"/);
  assert.match(filters, /aria-hidden=\{!mobileOpen\}/);
  assert.match(filters, /fdrawer-body filters/);
  assert.match(filters, /aria-label="Minimum price"/);
  assert.match(filters, /aria-label="Maximum price"/);
  assert.match(filters, /const params = new URLSearchParams\(sp\.toString\(\)\)/);
  assert.match(filters, /aria-label="Sort products"/);
  assert.match(css, /\.shop-wrap \.st-btn, \.shop-wrap \.sort-select\s*\{\s*min-height:\s*44px/s);
  assert.match(css, /\.shop-wrap \.fdrawer-bg:not\(\.open\)\s*\{\s*visibility:\s*hidden/);
});

test('mobile catalog uses a balanced toolbar, real filters and an accessible sheet', () => {
  assert.match(layout, /className="st-count-line"/);
  assert.match(layout, /hasFilters && <Link className="st-clear" href="\/products"/);
  assert.match(css, /\.shop-wrap \.shop-toolbar \{ display: grid; grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\)/);
  assert.match(css, /\.shop-wrap \.fdrawer \{ position: absolute; inset: auto 0 0/);
  assert.match(css, /\.shop-wrap \.fdrawer \{[^}]*transform: translateY\(100%\)/);
  assert.match(filters, /role="dialog" aria-modal=\{mobileOpen \? "true" : undefined\}/);
  assert.match(filters, /event\.key === "Escape"/);
  assert.match(filters, /document\.body\.style\.overflow = overflow/);
  assert.match(filters, /previous\?\.focus\(\)/);
  assert.match(filters, /aria-labelledby="flt-keyword"/);
  assert.match(filters, /push\(\{ q: keyword\.trim\(\) \|\| undefined \}\)/);
  assert.match(filters, /params\.toString\(\) !== sp\.toString\(\)/);
  assert.match(filters, /setKeyword\(""\).*router\.push\("\/products"/);
});

test('category navigation preserves other active filters and product actions remain real', () => {
  assert.match(page, /\["q", "min", "max", "size", "color", "avail", "sort", "onsale"\] as const/);
  assert.match(page, /params\.set\(key, sp\[key\]!\)/);
  assert.match(css, /\.shop-wrap \.shop-grid \.pcard-img \{ border: 1px solid var\(--line\); border-radius: 12px/);
  assert.match(css, /\.shop-wrap \.shop-grid \.qadd \{ width: 44px; height: 44px/);
  const card = fs.readFileSync('components/parts.tsx','utf8');
  assert.match(card, /<QuickAdd p=\{p\} \/>/);
  assert.match(card, /<CardMedia images=\{p\.images\}/);
});


test('catalog quick-add keeps its accessible target without a border or background', () => {
  assert.match(css, /\.shop-wrap \.shop-grid \.qadd \{[^}]*background:\s*transparent/s);
  assert.doesNotMatch(css, /\.shop-wrap \.shop-grid \.qadd::before/);
  assert.match(css, /\.qadd:focus-visible \{[^}]*outline:/);
});
