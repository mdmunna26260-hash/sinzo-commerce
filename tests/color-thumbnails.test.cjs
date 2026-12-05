const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('linked color thumbnails are larger, portrait-shaped, and remain large on narrow phones', () => {
  const css = fs.readFileSync('app/globals.css', 'utf8');
  const block = /\.color-swatch\s*\{([^}]+)\}/.exec(css)?.[1];
  assert.ok(block);
  assert.match(block, /width:\s*72px/);
  assert.match(block, /height:\s*90px/);
  assert.match(block, /border-radius:\s*8px/);
  const row = /\.color-family-row\s*\{([^}]+)\}/.exec(css)?.[1];
  assert.ok(row);
  assert.match(row, /flex-wrap:\s*wrap/);
  assert.doesNotMatch(row, /overflow-x:\s*auto/);
  assert.match(css, /\.color-family-more:focus-visible/);
  assert.doesNotMatch(css, /\.color-swatch\s*\{[^}]*width:\s*(?:36|40)px/);
  assert.match(css, /\.color-swatch\.active\s*\{[^}]*border:/);
  assert.match(css, /\.color-swatch:focus-visible/);
});

test('both current and sibling colors have matching responsive image sizes and retain links', () => {
  const src = fs.readFileSync('app/products/[slug]/client.tsx', 'utf8');
  const family = src.slice(src.indexOf('COLOR FAMILY selector'), src.indexOf('{sizes.length > 0'));
  assert.equal((family.match(/sizes="72px"/g) || []).length, 2);
  assert.equal((family.match(/width=\{72\} height=\{90\}/g) || []).length, 2);
  assert.match(family, /href=\{"\/products\/" \+ product.slug\}/);
  assert.match(family, /href=\{"\/products\/" \+ c.slug\}/);
  assert.match(family, /aria-current="page"/);
  assert.match(family, /role="group" aria-label="Available colors"/);
});


test('the visible count fits two rows at multiple mobile widths and updates for gaps', () => {
  const { loader } = require('./load-ts.cjs');
  const { colorThumbnailLimit } = loader()('lib/color-thumbnails.ts');
  assert.equal(colorThumbnailLimit(236, 10), 6);  // 3 per row
  assert.equal(colorThumbnailLimit(318, 10), 8);  // 4 per row
  assert.equal(colorThumbnailLimit(80, 8), 2);
  assert.equal(colorThumbnailLimit(0, 8), 2);
  assert.equal(colorThumbnailLimit(400, 12), 8);
});

test('extra colors can be expanded and collapsed without hiding the current color', () => {
  const { loader } = require('./load-ts.cjs');
  const { colorThumbnailVisibility } = loader()('lib/color-thumbnails.ts');
  assert.deepEqual(colorThumbnailVisibility(5, 8, false), { visible: 5, hidden: 0 });
  assert.deepEqual(colorThumbnailVisibility(11, 8, false), { visible: 8, hidden: 3 });
  assert.deepEqual(colorThumbnailVisibility(11, 8, true), { visible: 11, hidden: 3 });
  assert.deepEqual(colorThumbnailVisibility(11, null, false), { visible: 11, hidden: 0 });
  const src = fs.readFileSync('app/products/[slug]/client.tsx', 'utf8');
  assert.match(src, /colorFamily\.slice\(0, Math\.max\(0, colorVisibility\.visible - 1\)\)/);
  assert.match(src, /aria-expanded=\{showAllColors\}/);
  assert.match(src, /aria-controls="product-color-options"/);
  assert.match(src, /new ResizeObserver\(measure\)/);
  assert.match(src, /setShowAllColors\(false\)/);
  assert.match(src, /Show all colors/);
  assert.match(src, /Show fewer colors/);
});
