/* Order-list filters. The list used to filter payment/date/zone in the browser, on the 50 rows
   already on screen, so "Paid + last 7 days" quietly answered a different question than the one
   being asked. These tests pin the two things that make the server-side version trustworthy:
   the URL can never produce a 500 (garbage in → "no filter"), and the Dhaka day boundaries are
   the store's day, not UTC's.
*/
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader } = require('./load-ts.cjs');

const F = loader()('lib/order-filters.ts');
const parse = (params) => F.parseOrderFilters(params);
const where = (params, now) => F.orderFilterWhere(F.parseOrderFilters(params), now);

/* 2026-12-27 22:10 Dhaka = 16:10 UTC (the phone clock in the report) */
const NOW = new Date('2026-12-27T16:10:00Z');

test('an empty or junk URL is "no filter", never a broken query', () => {
  assert.deepEqual(F.orderFilterWhere(F.EMPTY_ORDER_FILTERS, NOW), {});
  for (const params of [
    {}, { product: 'abc' }, { product: '-3' }, { product: '99999999999999' }, { product: '0' },
    { range: 'lastyear' }, { payment: 'WHATEVER' }, { zone: 'MARS' },
    { size: 'x'.repeat(40) }, { size: '<script>' }, { from: '2026-02-31' }, { to: '27-12-2026' },
  ]) {
    const parsed = parse(params);
    assert.equal(F.orderFilterCount(parsed), 0, JSON.stringify(params) + ' must not count as a filter');
    assert.deepEqual(F.orderFilterWhere(parsed, NOW), {}, JSON.stringify(params));
  }
  assert.equal(parse({ q: '   ' }).q, '');
});

test('a product filter becomes an item-existence filter (any line, not the first)', () => {
  const parsed = parse({ product: '42' });
  assert.equal(parsed.product, 42);
  assert.deepEqual(F.orderFilterWhere(parsed, NOW), { AND: [{ items: { some: { productId: 42 } } }] });
});

test('a size filter matches the stored "size · colour" label and covers deleted variants', () => {
  const built = where({ size: 'XL' }, NOW);
  const clause = built.AND[0].items.some.OR;
  assert.deepEqual(clause, [
    { variant: 'XL' },                       // variant without a colour
    { variant: { startsWith: 'XL · ' } },     // "XL · White"
    { variant: { startsWith: 'XL / ' } },     // legacy separator
  ]);
  // "M" must not silently also mean "M · …" colours of a *large* size: the separator is part
  // of the pattern, so "XL" can never be matched by "L".
  assert.equal(clause[1].variant.startsWith, 'XL · ');
  assert.ok(!clause[1].variant.startsWith.startsWith('L '));
});

test('payment, zone and a preset range compose with AND', () => {
  const built = where({ payment: 'PAID', zone: 'INSIDE_DHAKA', range: 'today' }, NOW);
  const flat = JSON.stringify(built);
  assert.match(flat, /"paymentStatus":"PAID"/);
  assert.match(flat, /"area":"INSIDE_DHAKA"/);
  assert.match(flat, /"createdAt"/);
  const range = built.AND.find((clause) => clause.createdAt).createdAt;
  // Dhaka midnight is 18:00 UTC the day before (UTC+6)
  assert.equal(range.gte.toISOString(), '2026-12-26T18:00:00.000Z');
  assert.equal(range.lt.toISOString(), '2026-12-27T18:00:00.000Z');
});

test('"last 7 days" includes today and the six days before it (Dhaka days, not 168 hours)', () => {
  const range = F.orderFilterRange(parse({ range: 'week' }), NOW);
  assert.equal(range.gte.toISOString(), '2026-12-20T18:00:00.000Z'); // 21 Dec 00:00 Dhaka
  assert.equal(range.lt.toISOString(), '2026-12-27T18:00:00.000Z'); // 28 Dec 00:00 Dhaka
  const y = F.orderFilterRange(parse({ range: 'yesterday' }), NOW);
  assert.equal(y.gte.toISOString(), '2026-12-25T18:00:00.000Z');
  assert.equal(y.lt.toISOString(), '2026-12-26T18:00:00.000Z');
});

test('a custom range is inclusive of both dates, and a backwards range is a typo', () => {
  const range = F.orderFilterRange(parse({ range: 'custom', from: '2026-12-01', to: '2026-12-03' }), NOW);
  assert.equal(range.gte.toISOString(), '2026-11-30T18:00:00.000Z'); // 1 Dec 00:00 Dhaka
  assert.equal(range.lt.toISOString(), '2026-12-03T18:00:00.000Z'); // 4 Dec 00:00 Dhaka (exclusive)
  const swapped = F.orderFilterRange(parse({ range: 'custom', from: '2026-12-03', to: '2026-12-01' }), NOW);
  assert.equal(swapped.gte.toISOString(), range.gte.toISOString());
  // "custom" with no dates is the same as no range
  assert.equal(F.orderFilterRange(parse({ range: 'custom' }), NOW), null);
  // from/to without range=custom are ignored (stale URL after switching back to a preset)
  assert.equal(F.orderFilterRange(parse({ range: 'today', from: '2026-12-01' }), NOW).gte.toISOString(), '2026-12-26T18:00:00.000Z');
});

test('search splits terms, requires all of them, and looks into the order lines too', () => {
  const built = where({ q: 'sadia 017' }, NOW);
  assert.equal(built.AND.length, 2);
  const fields = built.AND[0].OR.map((clause) => Object.keys(clause).join(''));
  assert.deepEqual(fields, ['code', 'name', 'phone', 'courierConsignmentId', 'items']);
  assert.deepEqual(built.AND[0].OR[0].code, { contains: 'sadia' }); // SQLite path (no mode key)
  assert.ok(built.AND[1].OR[2].phone.contains === '017');
});

test('the count, the chips and the URL round-trip agree', () => {
  const parsed = parse({ q: 'orn-13', product: '7', size: 'M', payment: 'PENDING', zone: 'OUTSIDE_DHAKA', range: 'custom', from: '2026-12-01', to: '2026-12-05' });
  assert.equal(F.orderFilterCount(parsed), 6);
  assert.deepEqual(F.activeOrderFilters(parsed), ['q', 'product', 'size', 'payment', 'zone', 'range']);
  const query = F.filtersToSearch(parsed);
  const back = parse(Object.fromEntries(query.entries()));
  assert.deepEqual(back, parsed);
  // a preset range never leaks stale from/to into the URL
  assert.equal(F.filtersToSearch(parse({ range: 'today', from: '2026-12-01' })).get('from'), null);
});

test('the size picker orders letters, then numbers, then the rest', () => {
  assert.deepEqual(F.sortSizes(['32', 'XL', 'M', null, 'M', '30', 'Free Size', 'S']),
    ['S', 'M', 'XL', '30', '32', 'Free Size']);
});
