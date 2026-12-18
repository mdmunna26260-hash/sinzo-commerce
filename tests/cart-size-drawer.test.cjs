const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { loader } = require('./load-ts.cjs');
const { updateCartLine } = loader({})('lib/cart-lines.ts');
const line = (id, qty, stock = 5) => ({ key: `1:${id}`, productId: 1, variantId: id, size: id === 1 ? 'M' : 'L', price: 100, qty, stock });

test('size change merges destination and respects stock without mutating input', () => {
  const a = line(1, 2), b = line(2, 3);
  const out = updateCartLine([a, b], a.key, { variantId: 2, size: 'L', price: 200, stock: 4 });
  assert.equal(out.length, 1);
  assert.deepEqual([out[0].key, out[0].qty, out[0].price, out[0].size], ['1:2', 4, 200, 'L']);
  assert.equal(a.qty, 2); assert.equal(b.qty, 3);
});
test('ordinary patch retains line order; missing line does nothing', () => {
  const a = line(1, 1), b = line(2, 1), c = [a, b];
  assert.deepEqual(updateCartLine(c, a.key, { sizes: ['M', 'L'] }).map(x => x.key), ['1:1', '1:2']);
  assert.deepEqual(updateCartLine(c, 'gone', { size: 'M' }), c);
});
test('add-to-cart opens drawer instead of add toast and both surfaces allow size changes', () => {
  const pdp = fs.readFileSync('app/products/[slug]/client.tsx', 'utf8');
  const quick = fs.readFileSync('components/quick-add.tsx', 'utf8');
  const drawer = fs.readFileSync('components/cart-drawer.tsx', 'utf8');
  const api = fs.readFileSync('app/api/cart/variant/route.ts', 'utf8');
  for (const s of [pdp, quick]) { assert.match(s, /openCart\?\.\(/); assert.doesNotMatch(s, /cartToast\(/); }
  assert.match(pdp, /aria-label="Change size"[^>]*value=\{size \|\| ""\}/);
  assert.match(pdp, /setSize\(e.target.value\); setQty\(1\)/);
  assert.match(drawer, /Change size for \$\{line.title\}/);
  assert.match(drawer, /params.set\("color", line.color \|\| ""\)/);
  assert.match(drawer, /price: match.price, stock: match.stock/);
  assert.match(drawer, /select:not\(\[disabled\]\)/);
  assert.match(api, /Math.min\(product.stock, candidate.stock\)/);
  assert.match(api, /candidate.price \?\? product.price/);
  assert.match(api, /product.preorder \? 99/);
});

test('variant endpoint enforces selected color, stock, product price and preorder', async () => {
  const variants = [
    { id: 1, size: 'M', color: null, price: null, stock: 6 },
    { id: 2, size: 'L', color: 'Black', price: 180, stock: 3 },
    { id: 3, size: 'L', color: null, price: null, stock: 0 },
  ];
  const product = { price: 150, stock: 2, preorder: false };
  const load = loader({
    'next/server': { NextResponse: { json: (data, init) => ({ data, status: init?.status || 200 }) } },
    '@/lib/db': { db: { product: { findUnique: async () => product }, productVariant: { findMany: async () => variants } } },
  });
  const { GET } = load('app/api/cart/variant/route.ts');
  const get = (params) => GET(new Request(`http://example.test/api/cart/variant?productId=1&${params}`));
  const regular = await get('size=M&color=');
  assert.equal(regular.data.match.stock, 2); assert.equal(regular.data.match.price, 150);
  assert.equal((await get('size=L&color=')).data.match, null);
  assert.equal((await get('size=L&color=Black')).data.match.id, 2);
  product.stock = 0;
  assert.equal((await get('size=M&color=')).data.match, null);
  product.preorder = true;
  const preorder = await get('size=L&color=');
  assert.equal(preorder.data.match.id, 3); assert.equal(preorder.data.match.stock, 99);
});
