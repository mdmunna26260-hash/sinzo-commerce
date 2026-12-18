const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const css = fs.readFileSync('app/globals.css', 'utf8');
const chrome = fs.readFileSync('components/chrome.tsx', 'utf8');

test('top announcement loops two equal groups with fades and accessible single copy', () => {
  assert.match(chrome, /\[0, 1\]\.map\(\(copy\)/);
  assert.match(chrome, /displayText\.split\("·"\)/);
  assert.match(chrome, /className="announce-track" aria-hidden="true"/);
  assert.match(chrome, /className="sr-only">\{displayText\}/);
  assert.match(css, /\.announce-top\s*\{[^}]*height:\s*32px[^}]*background:\s*#0b0b0a/s);
  assert.match(css, /\.announce-top::before, \.announce-top::after/);
  assert.match(css, /\.announce-top \.announce-group\s*\{[^}]*min-width:\s*100vw/s);
  assert.match(css, /\.announce-top \.announce-track\s*\{[^}]*animation-duration:\s*24s/s);
  assert.match(css, /prefers-reduced-motion: reduce[^}]*\.announce-track\s*\{\s*animation:\s*none/s);
});

test('hero-bottom announcement remains a static separate presentation', () => {
  assert.match(chrome, /includes\("announce-hero-bottom"\)/);
  assert.match(css, /\.announce-hero-bottom \.announce-track\s*\{\s*animation:\s*none/);
});

test('announcement is hidden only on product detail pages', () => {
  const productDetail = fs.readFileSync('app/products/[slug]/page.tsx', 'utf8');
  const products = fs.readFileSync('app/products/page.tsx', 'utf8');
  const home = fs.readFileSync('app/page.tsx', 'utf8');
  assert.doesNotMatch(productDetail, /<Announcement\b/);
  assert.match(productDetail, /<Header\b/);
  assert.match(products, /<Announcement\b/);
  assert.match(home, /<Announcement\b/);
});
