/* Multi-pack builder. The shop prices quantity combos in lib/combo.ts ("3 ta 2300") and the
   server re-prices every order from those tiers, so this module only has to get two things
   right: never offer a "deal" that is not cheaper, and never let a slot be filled with a
   variant that cannot ship.
*/
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader } = require('./load-ts.cjs');

const P = loader()('lib/packs.ts');

const v = (id, color, size, stock, price) => ({ id, color, size, stock, price });

test('the pack switch always has a 1-pack, then only tiers that are genuinely cheaper', () => {
  const options = P.packOptions(1200, '[{"qty":2,"total":2200},{"qty":3,"total":3000}]');
  assert.deepEqual(options.map((o) => [o.qty, o.total, o.unit, o.save]), [
    [1, 1200, 1200, 0],
    [2, 2200, 1100, 200],
    [3, 3000, 1000, 600],
  ]);
  assert.deepEqual(options.map((o) => o.label), ['1-pack', '2-pack', '3-pack']);
  // a tier that costs MORE than 3 singles is not a deal — comboQuote ignores it, so must we
  assert.deepEqual(P.packOptions(1200, [{ qty: 3, total: 3700 }]).map((o) => o.qty), [1]);
  // same price is not a saving either
  assert.deepEqual(P.packOptions(1200, [{ qty: 2, total: 2400 }]).map((o) => o.qty), [1]);
  // no tiers, broken JSON, or a missing price → just the 1-pack
  assert.deepEqual(P.packOptions(1200, null).map((o) => o.qty), [1]);
  assert.deepEqual(P.packOptions(1200, 'not json').map((o) => o.qty), [1]);
  assert.deepEqual(P.packOptions(0, [{ qty: 2, total: 100 }]), []);
});

test('slots pre-fill with the variant being viewed, then other colours, then the rest', () => {
  const variants = [v(1, 'Black', 'M', 5), v(2, 'Black', 'L', 0), v(3, 'White', 'M', 3), v(4, 'Beige', 'M', 0), v(5, 'Navy', 'M', 2)];
  // active = Black/M, so slot 1 is Black/M, then a different colour that has stock (White), then Navy
  assert.deepEqual(P.defaultPackSlots(3, variants, 1, false), [1, 3, 5]);
  // an out-of-stock active variant still seeds slot 1 (the shopper chose it) and the UI blocks it
  assert.deepEqual(P.defaultPackSlots(2, variants, 2, false), [2, 3]);
  // preorder: stock no longer filters, but variety still wins over three blacks
  assert.deepEqual(P.defaultPackSlots(3, variants, 1, true), [1, 3, 4]);
  // a one-variant product repeats the variant — three of the same item is a legitimate order
  assert.deepEqual(P.defaultPackSlots(3, [v(9, 'Black', 'M', 10)], 9, false), [9, 9, 9]);
  // nothing to choose (no variants at all) → empty slots, the plan still works with variantId null
  assert.deepEqual(P.defaultPackSlots(2, [], null, false), [null, null]);
  // active variant missing from the list → start from the catalogue
  assert.deepEqual(P.defaultPackSlots(1, variants, 999, false), [1]);
});

test('a pack is addable only when every slot has a shipping variant', () => {
  const variants = [v(1, 'Black', 'M', 5), v(2, 'White', 'M', 0)];
  const three = P.packOptions(1200, [{ qty: 3, total: 3000 }])[1];
  assert.equal(three.qty, 3);

  const good = P.packPlan([1, 1, 1], three, variants, {});
  assert.equal(good.ok, true);
  assert.deepEqual(good.lines, [{ variantId: 1, qty: 1 }, { variantId: 1, qty: 1 }, { variantId: 1, qty: 1 }]);
  assert.equal(good.total, 3000);
  assert.equal(good.unit, 1000);

  const outOfStock = P.packPlan([1, 2, 1], three, variants, {});
  assert.equal(outOfStock.ok, false);
  assert.match(outOfStock.reason, /White · M stock e nei/);
  assert.deepEqual(outOfStock.lines, []);

  // preorder products ship against future stock, so a zero-stock slot is fine there
  assert.equal(P.packPlan([1, 2, 1], three, variants, { preorder: true }).ok, true);

  // short pack (shopper removed a slot) is refused rather than silently charging for 2
  assert.match(P.packPlan([1, 1], three, variants, {}).reason, /3 ta item lagbe/);
  // unknown variant id (deleted between render and tap)
  assert.match(P.packPlan([1, 1, 404], three, variants, {}).reason, /Item 3/);
  // a product with no variants: one line per unit, and checkout merges them
  assert.equal(P.packPlan([null, null, null], three, [], {}).ok, true);
});

test('labels and the summary line read the way the card shows them', () => {
  assert.equal(P.variantLabel(v(1, 'Black', 'M')), 'Black · M');
  assert.equal(P.variantLabel(v(1, 'Black', null)), 'Black');
  assert.equal(P.variantLabel(v(1, null, 'M')), 'M');
  assert.equal(P.variantLabel(v(77, '', '')), 'Variant #77');
  const options = P.packOptions(1200, [{ qty: 3, total: 3000 }]);
  assert.equal(P.packSummary(options[0]), '৳1,200');
  assert.equal(P.packSummary(options[1]), '৳3,000 · ৳1,000 each · save ৳600');
});

test('the pack price shown is the price the cart will charge, never the tier alone', () => {
  const variants = [v(1, 'Black', 'M', 5, 1200), v(2, 'White', 'M', 5, 1200), v(3, 'Navy', 'M', 5, 800)];
  const three = P.packOptions(1200, [{ qty: 3, total: 3000 }])[1];
  // all base-price variants → the tier total exactly
  assert.deepEqual(P.packPayTotal([1, 2, 1], three, variants, 1200), { base: 3600, pay: 3000, save: 600 });
  // cheaper variants sum below the tier: checkout quotes min(3600→2400, 3000), so the page does too
  assert.deepEqual(P.packPayTotal([3, 3, 3], three, variants, 1200), { base: 2400, pay: 2400, save: 0 });
  // a slot that is still empty counts at the base price, so the summary never reads ৳0
  assert.deepEqual(P.packPayTotal([1, null, null], three, variants, 1200), { base: 3600, pay: 3000, save: 600 });
});

test('stock is checked exactly the way checkout checks it', () => {
  const variants = [v(1, 'Black', 'M', 4), v(2, 'White', 'M', 2)];
  const three = P.packOptions(1200, [{ qty: 3, total: 3000 }])[1];
  // three of the same variant: the cart merges them into one line of qty 3
  assert.equal(P.packPlan([1, 1, 1], three, variants, {}).ok, true);
  assert.equal(P.packPlan([1, 1, 1], three, variants, { productStock: 3 }).ok, true);
  // ...so a variant with 2 in stock cannot fill three slots
  assert.match(P.packPlan([2, 2, 2], three, variants, {}).reason, /White · M matro 2 ta ache/);
  // the product's own stock caps the whole pack (checkout: qtyForProduct > product.stock)
  assert.match(P.packPlan([1, 1, 1], three, variants, { productStock: 2 }).reason, /stock matro 2 ta/);
  // preorder ignores both caps
  assert.equal(P.packPlan([2, 2, 2], three, variants, { preorder: true, productStock: 0 }).ok, true);
});

test('a 2-pack is the same machine with two slots — not a special case', () => {
  const variants = [v(1, 'Black', 'M', 6), v(2, 'White', 'M', 6, 1200), v(3, 'Navy', 'M', 0)];
  const options = P.packOptions(1200, '[{"qty":2,"total":2200},{"qty":3,"total":3000}]');
  assert.deepEqual(options.map((o) => [o.qty, o.total, o.unit, o.save]), [
    [1, 1200, 1200, 0],
    [2, 2200, 1100, 200],
    [3, 3000, 1000, 600],
  ]);
  const two = options.find((o) => o.qty === 2);
  // three tiers on the page (1/2/3), and the 2-pack fills exactly two slots
  assert.deepEqual(P.defaultPackSlots(two.qty, variants, 1, false), [1, 2]);
  const plan = P.packPlan([1, 2], two, variants, { productStock: 2 });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.lines, [{ variantId: 1, qty: 1 }, { variantId: 2, qty: 1 }]);
  assert.equal(plan.total, 2200);
  // a 2-pack with a third slot is refused (the page never asks, the guard still holds)
  assert.match(P.packPlan([1, 2, 1], two, variants, {}).reason, /2 ta item lagbe/);
  // the same variant twice is a legitimate 2-pack, but the stock cap still decides
  assert.equal(P.packPlan([1, 1], two, variants, {}).ok, true);
  assert.match(P.packPlan([3, 3], two, [...variants], {}).reason, /Navy · M/);
  // price shown = min(variant sum, 2-pack total), exactly like checkout
  assert.deepEqual(P.packPayTotal([1, 1], two, variants, 1200), { base: 2400, pay: 2200, save: 200 });
});
