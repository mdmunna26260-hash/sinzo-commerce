const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader } = require('./load-ts.cjs');
const { discountPercent, pickDiscountProducts, pickLimitedProducts, selectHomeShelves } = loader()('lib/home-merchandising.ts');

const p = (id, patch = {}) => ({ id, price: 1000, comparePrice: null, stock: 20, lowStock: 5, position: id, badge: null, preorder: false, ...patch });

test('homepage discounts include only real in-stock reductions and rank the strongest offer first', () => {
  const products = [
    p(1, { price: 800, comparePrice: 1000 }),
    p(2, { price: 500, comparePrice: 1000 }),
    p(3, { price: 1200, comparePrice: 1000 }),
    p(4, { price: 600, comparePrice: 1000, stock: 0 }),
    p(5, { price: 600, comparePrice: 1000, stock: 0, preorder: true }),
  ];
  assert.deepEqual(pickDiscountProducts(products).map((x) => x.id), [2, 5, 1]);
  assert.equal(discountPercent(products[1]), 50);
  assert.equal(discountPercent(products[2]), 0);
});

test('homepage limited shelf uses honest stock quantities instead of fake scarcity', () => {
  const products = [p(1, { stock: 30 }), p(2, { stock: 6 }), p(3, { stock: 12 }), p(4, { stock: 0 }), p(5, { stock: 40, badge: 'limited' })];
  assert.deepEqual(pickLimitedProducts(products).map((x) => x.id), [2, 3, 5]);
});

test('a catalogue with healthy inventory produces no fabricated limited shelf', () => {
  const products = Array.from({ length: 7 }, (_, index) => p(index + 1, { stock: 40 - index }));
  assert.deepEqual(pickLimitedProducts(products), []);
});


test('shelves prefer new available products in configured order and do not count disabled sections', () => {
  const a = Array.from({length: 9}, (_, i) => p(i + 1));
  const result = selectHomeShelves([{id:'featured',enabled:false},{id:'bestsellers',enabled:true},{id:'discounts',enabled:true}], {
    featured: a, bestsellers: a.slice(0, 5), discounts: [a[0], a[1], ...a.slice(5), p(99, {stock:0})],
  });
  assert.equal(result.featured, undefined);
  assert.deepEqual(result.bestsellers.map(x => x.id), [1,2,3,4,5]);
  assert.deepEqual(result.discounts.map(x => x.id), [6,7,8,9,1,2]);
});

test('small catalogues repeat only enough items to keep a useful shelf', () => {
  const items = [p(1),p(2),p(3)];
  const result = selectHomeShelves([{id:'featured',enabled:true},{id:'bestsellers',enabled:true}], {featured:items,bestsellers:[...items,items[0]]});
  assert.deepEqual(result.bestsellers.map(x => x.id), [1,2,3]);
});


test('all merchandising shelves fill up to eight, preferring fresh products and never duplicating within a shelf', () => {
  const items = Array.from({length: 12}, (_, i) => p(i + 1));
  const result = selectHomeShelves([{id:'featured',enabled:true},{id:'bestsellers',enabled:true},{id:'discounts',enabled:true}], {
    featured: items, bestsellers: [...items, items[0]], discounts: items.slice(0, 6),
  });
  assert.deepEqual(result.featured.map(x => x.id), [1,2,3,4,5,6,7,8]);
  assert.deepEqual(result.bestsellers.map(x => x.id), [9,10,11,12,1,2,3,4]);
  assert.deepEqual(result.discounts.map(x => x.id), [1,2,3,4,5,6]);
  assert.equal(new Set(result.bestsellers.map(x => x.id)).size, 8);
});

test('collection candidate filtering happens before the cap; reviews are capped; no unused winter query', () => {
  const fs = require('node:fs');
  const page = fs.readFileSync('app/page.tsx', 'utf8');
  assert.match(page, /const collectionProducts = \{[\s\S]*?status: "ACTIVE"[\s\S]*?variants: \{ some: \{ stock: \{ gt: 0 \} \} \}[\s\S]*?take: 24/);
  assert.equal((page.match(/include: \{ products: collectionProducts \}/g) || []).length, 3);
  // unused winter query was removed: it ran on every revalidation and nothing rendered it
  assert.doesNotMatch(page, /winterProducts|winterCatIds/);
  assert.match(page, /take: HOME_REVIEW_LIMIT/);
  assert.match(fs.readFileSync('components/recently-viewed-server.tsx', 'utf8'), /slice\(0, homepage \? 8 : 6\)/);
});
