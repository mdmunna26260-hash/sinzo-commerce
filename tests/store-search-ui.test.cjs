const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { loader } = require('./load-ts.cjs');
const { searchTerms } = loader()('lib/search-terms.ts');
const source = fs.readFileSync('components/store-search.tsx', 'utf8');
const chrome = fs.readFileSync('components/chrome.tsx', 'utf8');
const css = fs.readFileSync('app/globals.css', 'utf8');

test('search token guard matches server rules including hyphens, unicode and noise', () => {
  assert.deepEqual(searchTerms('a'), []);
  assert.deepEqual(searchTerms('a-b'), ['a-b']);
  assert.deepEqual(searchTerms('শার্ট'), ['শার্ট']);
  assert.deepEqual(searchTerms('!! hoodie   denim'), ['hoodie', 'denim']);
  assert.deepEqual(searchTerms('one two three four five six seven').length, 6);
  assert.match(fs.readFileSync('lib/search.ts', 'utf8'), /return searchTerms\(raw\)/);
});

test('search drawer uses catalogue categories, real endpoint and safe no-results display', () => {
  assert.match(chrome, /<StoreSearch categories=\{categories\}/);
  assert.match(source, /categories\.slice\(0, 8\)\.map/);
  assert.match(source, /fetch\("\/api\/search\?q=" \+ encodeURIComponent\(value\)/);
  assert.match(source, /controller\.abort\(\)/);
  assert.match(source, /if \(active && queryRef\.current\.trim\(\) === value\) setResult/);
  assert.match(source, /result\.noResults \? "No matches — popular picks" : "Matching products"/);
  assert.match(source, /!result\.noResults && result\.products\.length > 0/);
  assert.match(source, /if \(!response\.ok\) throw/);
  assert.match(source, /href=\{"\/products\/" \+ product\.slug\}/);
});

test('search drawer supports close, escape, focus management and light/dark styling', () => {
  assert.match(source, /role="dialog" aria-modal="true"/);
  assert.match(source, /event\.key === "Escape"/);
  assert.match(source, /document\.body\.style\.overflow = "hidden"/);
  assert.match(source, /previous\?\.focus\(\)/);
  assert.match(source, /event\.key !== "Tab"/);
  assert.match(css, /\.search-panel\.store-search/);
  assert.match(css, /:root\[data-theme="dark"\] \.search-panel\.store-search/);
});
