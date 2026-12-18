const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const client = fs.readFileSync('app/products/[slug]/client.tsx', 'utf8');
const chrome = fs.readFileSync('components/chrome.tsx', 'utf8');
const css = fs.readFileSync('app/globals.css', 'utf8');

test('back-to-top is suppressed only on product detail paths', () => {
  assert.match(chrome, /const isProductDetail = \/\^\\\/products\\\/\[\^\/\]\+\\\/\?\$\//);
  assert.match(chrome, /if \(isProductDetail\) return null/);
  const isPdp = /^\/products\/[^/]+\/?$/;
  assert.equal(isPdp.test('/products/shirt'), true);
  for (const path of ['/', '/products', '/products/', '/cart']) assert.equal(isPdp.test(path), false);
});

test('sticky purchase button mirrors real selection and reuses cart action', () => {
  assert.match(client, /ref=\{addButtonRef\} className="btn pdp-add"/);
  assert.match(client, /getBoundingClientRect\(\)\.bottom <= 0/);
  assert.match(client, /IntersectionObserver\(update/);
  assert.match(client, /pastAddButton && !chart && !lightbox/);
  assert.match(client, /className="pdp-sticky-button"|className="btn pdp-sticky-button"/);
  assert.match(client, /disabled=\{\(avail <= 0 && !preorder\) \|\| adding \|\| buying\}[^\n]*onClick=\{addLine\}/);
  assert.match(client, /price\.toLocaleString\("en-IN"\)/);
  assert.match(client, /aria-label="Change size"/);
  assert.match(client, /classList\.remove\("pdp-sticky-visible"\)/);
  assert.match(css, /\.pdp-sticky-add \{ display: none; \}/);
  assert.match(css, /@media \(max-width: 899px\)\s*\{[^}]*body\.pdp-sticky-visible/s);
  assert.match(css, /body\.pdp-sticky-visible \.spin-launcher \{ display: none; \}/);
});

test('sticky bar keeps product, price, minimal size and accessible action compact', () => {
  const sticky = client.slice(client.indexOf('{showStickyAdd && ('), client.indexOf('{/* ---- expandable rows'));
  assert.match(sticky, /className="pdp-sticky-title"[^>]*>\{product\.title\}/);
  assert.match(sticky, /pdp-sticky-price/);
  assert.match(sticky, /aria-label="Change size"/);
  assert.match(sticky, /qty > 1/);
  assert.match(css, /\.pdp-sticky-add \{[^}]*display: flex; align-items: center/s);
  assert.match(css, /\.pdp-sticky-add \.pdp-sticky-button \{[^}]*min-height: 44px/s);
  assert.match(css, /\.pdp-sticky-size select \{[^}]*min-height: 44px[^}]*border: 0[^}]*background: transparent/s);
  assert.match(css, /\.pdp-sticky-title \{[^}]*text-overflow: ellipsis/s);
});
