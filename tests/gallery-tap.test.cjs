const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader } = require('./load-ts.cjs');
const { galleryClickBlockedUntil, shouldBlockGalleryClick } = loader()('lib/gallery-tap.ts');

test('ordinary tap permits the browser click immediately', () => {
  const until = galleryClickBlockedUntil(false, false, 1000);
  assert.equal(shouldBlockGalleryClick(until, 1000), false);
});

test('swiping, scrolling and cancelled touches suppress delayed clicks', () => {
  for (const [moved, cancelled] of [[true, false], [false, true], [true, true]]) {
    const until = galleryClickBlockedUntil(moved, cancelled, 1000);
    assert.equal(shouldBlockGalleryClick(until, 1000), true);
    assert.equal(shouldBlockGalleryClick(until, 1799), true);
    assert.equal(shouldBlockGalleryClick(until, 1800), false);
    const nextTap = galleryClickBlockedUntil(false, false, 1100);
    assert.equal(shouldBlockGalleryClick(nextTap, 1100), false);
  }
});
