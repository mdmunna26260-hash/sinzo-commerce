const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const css = fs.readFileSync('app/globals.css', 'utf8');
const menu = fs.readFileSync('components/chrome.tsx', 'utf8');
const cart = fs.readFileSync('components/cart-drawer.tsx', 'utf8');
test('menu and cart have supported light/dark glass with solid accessibility fallback', () => {
  assert.match(css, /\.mobile-menu-drawer, \.cart-drawer \{ background: var\(--bg\); \}/);
  assert.match(css, /@supports \(\(-webkit-backdrop-filter: blur\(1px\)\) or \(backdrop-filter: blur\(1px\)\)\)/);
  assert.match(css, /\.mobile-menu-drawer, \.cart-drawer \{\s*background: rgba\(250, 249, 247, \.72\);\s*-webkit-backdrop-filter: blur\(24px\)/);
  assert.match(css, /:root\[data-theme="dark"\] \.mobile-menu-drawer, :root\[data-theme="dark"\] \.cart-drawer \{\s*background: rgba\(19, 18, 16, \.78\)/);
  assert.match(css, /@media \(prefers-reduced-transparency: reduce\)/);
  assert.match(css, /\.header\.scrolled, :root\[data-theme="dark"\] \.header\.scrolled \{ background: var\(--bg\)/);
});
test('glass is visual only and preserves drawer interaction and accessibility', () => {
  assert.match(menu, /className="mobile-menu-drawer" role="dialog" aria-modal="true"/);
  assert.match(cart, /className="cart-drawer" role="dialog" aria-modal="true"/);
  assert.match(cart, /e.key === "Escape"/);
  assert.match(cart, /Change size for/);
  assert.match(css, /prefers-reduced-motion: reduce[^}]*cart-drawer-overlay, \.cart-drawer/s);
});
