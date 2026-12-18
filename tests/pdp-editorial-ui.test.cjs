const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const client = fs.readFileSync('app/products/[slug]/client.tsx', 'utf8');
const css = fs.readFileSync('app/globals.css', 'utf8');

test('product detail size and color controls expose selection without changing availability', () => {
  assert.match(client, /className="sizes" role="group" aria-label="Select size"/);
  assert.match(client, /aria-pressed=\{size === s\} disabled=\{stock <= 0 && !preorder\}/);
  assert.match(client, /aria-pressed=\{color === c\}/);
  assert.match(client, /\(sizeChartHtml \|\| sizeChartImage\).*setChart\(true\)/);
  assert.match(client, /setSize\(s\); setQty\(1\)/);
  assert.match(css, /\.pdp-info \.size-btn \{[^}]*min-height: 46px/);
  assert.match(css, /\.pdp-info \.sizechart-link:focus-visible/);
});

test('editorial refinement retains gallery, purchase, delivery and policy', () => {
  assert.match(client, /<MobileGallery images=\{product\.images\}/);
  assert.match(client, /onClick=\{addLine\}/);
  assert.match(client, /onClick=\{buyNow\}/);
  assert.match(client, /<EstimatedDelivery \/>/);
  assert.match(client, /Exchanges are available within 2 days of delivery/);
  assert.doesNotMatch(client, /className="pdp-meta"/);
  assert.match(css, /\.pdp-info h1 \{[^}]*line-height: 1\.12/);
});

test('mobile product breadcrumb has compact spacing above and below', () => {
  const page = fs.readFileSync('app/products/[slug]/page.tsx', 'utf8');
  assert.match(page, /className="pdp-breadcrumb"/);
  assert.match(css, /@media \(max-width: 900px\)\s*\{\s*\.pdp-breadcrumb \{ padding-top: 8px/);
  assert.match(css, /\.pdp-breadcrumb \+ \.pdp \{ padding-top: 8px/);
});
