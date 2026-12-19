const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const gallery = fs.readFileSync('components/mobile-gallery.tsx', 'utf8');
const product = fs.readFileSync('app/products/[slug]/client.tsx', 'utf8');
const guide = fs.readFileSync('components/size-recommender.tsx', 'utf8');
const css = fs.readFileSync('app/globals.css', 'utf8');

test('mobile gallery uses actual photos, colour and existing interaction without overlay controls', () => {
  assert.match(gallery, /images\.map\(\(im, i\)/);
  assert.doesNotMatch(gallery, /mgal-slide-counter|mgal-expand/);
  assert.doesNotMatch(product, /className="gal-zoom"|className="lb-count"/);
  assert.match(gallery, /colorLabel &&/);
  assert.match(gallery, /onTouchMove=\{onTouchMove\}/);
  assert.match(gallery, /onOpenOriginal\(active\)/);
  assert.doesNotMatch(gallery, /<SegmentedProgress/);
  assert.doesNotMatch(product, /<SegmentedProgress/);
  assert.match(gallery, /onClick=\{\(\) => onIndexChange\(i\)\}/);
  assert.match(css, /\.pdp-gallery-mobile \.mgal-thumbs \{ gap: 6px; padding: 4px 0 2px/);
  assert.match(css, /\.pdp-gallery-mobile \.mgal-thumbs button \{[^}]*clamp\(88px, 29%, 200px\)[^}]*aspect-ratio: 1[^}]*border-radius: 4px/);
  assert.match(gallery, /aria-selected=\{i === active\}/);
  assert.match(product, /colorLabel=\{color \|\| product\.colorName\}/);
  assert.match(css, /\.pdp-gallery-mobile \.mgal-viewport \{ aspect-ratio: 4 \/ 5/);
});

test('size selector keeps actual variant stock and resets quantity', () => {
  assert.match(product, /aria-pressed=\{size === s\} disabled=\{stock <= 0 && !preorder\}/);
  assert.match(product, /setSize\(s\); setQty\(1\)/);
  assert.match(css, /\.pdp-size-grid \.sizes \{ display: grid/);
  assert.match(css, /\.pdp-size-grid \.size-btn:disabled::after/);
});

test('size guide uses real chart and selected-colour stock, handles unavailable suggestions and focus', () => {
  assert.match(product, /stockMap=\{sizeStock\}/);
  assert.match(product, /sizeChartHtml=\{sizeChartHtml\}/);
  assert.match(product, /!chart && !lightbox && !sizeGuide/);
  assert.match(guide, /recommendSize\(\{ heightCm, weightKg, sizes, stockMap/);
  assert.match(guide, /result\.status === "uncertain"/);
  assert.match(guide, /disabled=\{result\.status !== "ok"\}/);
  assert.match(guide, /stockMap\[result\.size\]/);
  assert.match(guide, /not guaranteed equivalents/);
  assert.match(guide, /role="dialog" aria-modal="true"/);
  assert.match(guide, /event\.key === "Escape"/);
  assert.match(guide, /previous\.focus\(\)/);
});


test('size guide takes height in feet and inches and converts it for recommendations', () => {
  assert.match(guide, /aria-label="Height in feet"/);
  assert.match(guide, /aria-label="Height in inches"/);
  assert.match(guide, /\(heightFeet \* 12 \+ heightInches\) \* 2\.54/);
  assert.match(guide, /select:not\(\[disabled\]\)/);
  assert.doesNotMatch(guide, /\{heightCm\} cm/);
});


test('size guide displays numeric and letter estimates but applies the actual stocked variant', () => {
  assert.match(guide, /<small>Numeric<\/small><strong>\{result\.numericSize \|\| "—"\}<\/strong>/);
  assert.match(guide, /<small>Letter<\/small><strong>\{result\.alphaSize \|\| "—"\}<\/strong>/);
  assert.match(guide, /Product size: \{result\.size\}/);
  assert.match(guide, /result\.status === "ok" && \(stockMap\[result\.size\] \|\| 0\) > 0\) onApply\(result\.size\)/);
});


test('main images open from click or keyboard and suppress clicks following gestures', () => {
  for (const source of [gallery, product]) {
    assert.match(source, /shouldBlockGalleryClick\(/);
    assert.match(source, /galleryClickBlockedUntil\(!!/);
    assert.match(source, /e\.key === "Enter" \|\| e\.key === " "/);
    assert.match(source, /role=\{[^\n]*"button"/);
  }
});
