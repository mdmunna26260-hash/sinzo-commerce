const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const css = fs.readFileSync('app/globals.css', 'utf8');
const page = fs.readFileSync('app/page.tsx', 'utf8');

test('desktop homepage shelves centre incomplete rows without resizing cards or repeating products', () => {
  assert.match(css, /@media \(min-width: 900px\)\s*\{\s*\.home-main \.shelf-grid\s*\{[^}]*display: flex;[^}]*flex-wrap: wrap;[^}]*justify-content: center/s);
  assert.match(css, /\.home-main \.shelf-grid > \.pcard-cell\s*\{[^}]*flex: 0 0 calc\(33\.333333% - 13\.333333px\)/s);
  assert.match(css, /@media \(min-width: 1100px\)\s*\{\s*\.home-main \.shelf-grid > \.pcard-cell\s*\{\s*flex-basis: calc\(25% - 15px\)/s);
  const shelf = page.slice(page.indexOf('function ProductShelf('), page.indexOf('function CatTile('));
  assert.match(shelf, /products\.map\(/);
  assert.equal((shelf.match(/<ProductCard\b/g) || []).length, 1);
});

test('mobile shelves continue using the existing two-column grid', () => {
  assert.match(css, /@media \(max-width: 899px\)\s*\{\s*\.home-main \.shelf-grid\s*\{\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/s);
});
