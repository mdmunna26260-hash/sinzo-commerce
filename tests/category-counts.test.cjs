const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { loader } = require('./load-ts.cjs');
const { shopCategoryIds, shopCategoryCounts } = loader()('lib/category-tree.ts');

const categories = [
  { id: 1, parentId: null }, // Winter
  { id: 2, parentId: 1 },    // Zip hoodies
  { id: 3, parentId: 1 },    // Jackets
  { id: 4, parentId: 2 },    // Leather: child of a subcategory
  { id: 5, parentId: null }, // Polo
  { id: 6, parentId: 5 },    // Empty category
];

test('parent count includes all descendants exactly like the filter', () => {
  const direct = new Map([[1, 1], [2, 10], [3, 3], [4, 2], [5, 4], [null, 7]]);
  const counts = shopCategoryCounts(categories, direct);
  assert.deepEqual(shopCategoryIds(categories, 1), [1, 2, 3, 4]);
  assert.equal(counts.get(1), 16);
  assert.equal(counts.get(2), 12);
  assert.equal(counts.get(3), 3);
  assert.equal(counts.get(4), 2);
  assert.equal(counts.get(5), 4);
  assert.equal(counts.get(6), 0);
  // Counts and the product query share the same descendants.
  assert.equal(counts.get(1), shopCategoryIds(categories, 1).reduce((n, id) => n + (direct.get(id) || 0), 0));
});

test('zero-product parent reflects children, while null/unknown category counts stay out', () => {
  const direct = new Map([[2, 10], [3, 3], [999, 50], [null, 20]]);
  const counts = shopCategoryCounts(categories, direct);
  assert.equal(counts.get(1), 13);
  assert.equal(counts.get(5), 0);
  assert.equal(counts.has(999), false);
});

test('shop counts and queries use the shared category scope; overall count stays direct', () => {
  const page = fs.readFileSync('app/products/page.tsx', 'utf8');
  assert.match(page, /shopCategoryCounts\(cats, directCounts\)/);
  assert.match(page, /where\.categoryId = \{ in: shopCategoryIds\(cats, c\.id\) \}/);
  assert.match(page, /where: \{ status: "ACTIVE" \}/);
  assert.match(page, /activeTotal = catCounts\.reduce/);
});


test('category expansion includes descendants once even for malformed cycles', () => {
  assert.deepEqual(shopCategoryIds([{id:1,parentId:3},{id:2,parentId:1},{id:3,parentId:2}], 1), [1,2,3]);
});
