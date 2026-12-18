const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const css = fs.readFileSync('app/globals.css', 'utf8');
const card = fs.readFileSync('components/parts.tsx', 'utf8');
const home = fs.readFileSync('app/page.tsx', 'utf8');

test('shared cards show real size and color details together and retain the real quick add', () => {
  assert.match(card, /className="pcard-meta"/);
  assert.match(card, /sortSizes\(p\.sizes\)/);
  assert.match(card, /p\.colors\.slice\(0, 4\)/);
  assert.match(card, /aria-label=\{"Colors: " \+ p\.colors\.join/);
  assert.match(card, /<QuickAdd p=\{p\} \/>/);
  assert.match(card, /<CardMedia images=\{p\.images\}/);
  assert.match(css, /\.pcard-meta \{ display: flex/);
  assert.match(css, /\.pcard-meta \.pcard-sizes \{[^}]*min-width: 0/s);
});

test('homepage remains data-driven and keeps responsive editorial shelves', () => {
  assert.match(home, /<HeroCarousel key="hero" slides=\{heroSlides\}/);
  assert.match(home, /<ProductCard key=\{product\.id\} p=\{product\}/);
  assert.match(home, /sectionCfg\.filter\(\(x\) => x\.enabled\)/);
  assert.match(css, /\.home-main \.section \{ padding-top: clamp/);
  assert.match(css, /\.home-main \.shelf-grid \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(css, /\.home-main \.sh-link:focus-visible/);
});
