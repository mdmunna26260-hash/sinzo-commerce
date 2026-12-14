const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const css = fs.readFileSync('app/globals.css', 'utf8');
const header = fs.readFileSync('components/chrome.tsx', 'utf8');

test('store header starts transparent and gains theme-aware frost on scroll', () => {
  const block = /\.header\s*\{([^}]*)\}/.exec(css)?.[1] || '';
  assert.match(block, /background:\s*transparent/);
  assert.match(block, /backdrop-filter:\s*none/);
  assert.match(block, /box-shadow:\s*none/);
  assert.match(css, /\.header\.scrolled\s*\{[^}]*backdrop-filter:\s*blur\(/s);
  assert.match(css, /:root\[data-theme="dark"\] \.header\.scrolled\s*\{[^}]*background:/s);
  assert.match(css, /@supports not[\s\S]*?\.header\.scrolled\s*\{\s*background:/);
  assert.match(header, /syncBackground\(lastY\.current\)/);
  assert.match(header, /const next = y > 24/);
  assert.match(header, /scrolled \? " scrolled" : ""/);
});

test('sticky position and hide-on-scroll remain intact, including reduced motion', () => {
  assert.match(css, /\.header\s*\{[^}]*position:\s*sticky/);
  assert.match(css, /\.header\.hid\s*\{[^}]*translateY/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.header\s*\{\s*transition:\s*none/);
  assert.match(header, /cancelAnimationFrame\(frame\)/);
});

test('mobile header retains original logo and theme button while preserving menu and cart behavior', () => {
  assert.match(css, /\.header \.header-inner \{ height: 58px; gap: 0;/);
  assert.match(css, /\.logo \{ font-family: var\(--font-logo\)/);
  assert.doesNotMatch(css, /\.header \.logo \{[^}]*font-family:/s);
  assert.match(css, /\.header \.header-actions \{[^}]*margin-left: auto/s);
  assert.doesNotMatch(css, /\.header \.theme-toggle \{/);
  assert.match(css, /\.header \.header-actions \.icon-btn \{[^}]*width: 40px; height: 40px/s);
  assert.match(header, /aria-label=\{count \? `Cart, \$\{count\}/);
  assert.match(header, /openCartOnClick\(e, openCart\)/);
  assert.match(header, /aria-label="Open menu"/);
});
