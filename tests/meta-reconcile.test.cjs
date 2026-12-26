/* "Meta says 20 purchases, the dashboard says 14" — the reconciliation report must name
   the reason instead of guessing. These tests pin the four measurable causes:
   another deployment sharing the pixel, orphan (test/manual) purchase events, two ids for
   one order (no dedup), and orders that never reached Meta at all.
*/
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader } = require('./load-ts.cjs');

const reconcile = () => loader()('lib/meta-reconcile.ts').reconcileMetaPurchases;

const days = ['2026-12-24', '2026-12-25', '2026-12-26'];
const order = (code, channel, status = 'PENDING', iso = '2026-12-26T06:00:00Z') => ({ code, channel, status, createdAt: new Date(iso) });
const capi = (eventId, iso = '2026-12-26T06:00:00Z') => ({ eventId, createdAt: new Date(iso) });

test('another deployment selling into the same pixel explains the extra purchases', () => {
  const orders = [
    ...Array.from({ length: 14 }, (_, i) => order(`ORD-${1000 + i}`, 'vercel')),
    ...Array.from({ length: 6 }, (_, i) => order(`ORD-2000 + ${i}`.replace(' + ', '-'), 'vps')),
  ];
  const report = reconcile()({
    orders,
    serverEvents: orders.map((o) => capi(o.code)),
    ownChannel: 'vercel',
    days,
  });
  assert.equal(report.totals.orders, 20);
  assert.equal(report.totals.ownChannel, 14);
  assert.equal(report.totals.otherChannel, 6);
  assert.equal(report.totals.purchaseEvents, 20);
  // Meta counts 20 (both deployments); this panel's own orders are 14 — the reported gap
  assert.equal(report.totals.matchedEvents, 20);
  assert.deepEqual(report.channels, [{ channel: 'vercel', orders: 14 }, { channel: 'vps', orders: 6 }]);
});

test('purchase events with no order behind them are flagged as orphans (test button, legacy ids)', () => {
  const report = reconcile()({
    orders: [order('ORD-1001', 'vercel')],
    serverEvents: [capi('ORD-1001'), capi('test_lq3k2'), capi('ev_m9x_ORD-9')],
    ownChannel: 'vercel',
    days,
  });
  assert.equal(report.totals.purchaseEvents, 3);
  assert.equal(report.totals.matchedEvents, 1);
  assert.equal(report.totals.orphanEvents, 2);
  assert.deepEqual(report.orphanEventIds, ['test_lq3k2', 'ev_m9x_ORD-9']);
});

test('the same id sent twice is a retry (deduped by Meta), not a second purchase', () => {
  const report = reconcile()({
    orders: [order('ORD-1001', 'vercel')],
    serverEvents: [capi('ORD-1001'), capi('ORD-1001'), capi('ORD-1001')],
    ownChannel: 'vercel',
    days,
  });
  assert.equal(report.totals.purchaseEvents, 1);
  assert.deepEqual(report.repeatedEventIds, [{ eventId: 'ORD-1001', sends: 3 }]);
});

test('a pixel id the server never sent is reported as a possible double count', () => {
  // legacy order: success page fired the pixel with the checkout eid, CAPI used the code
  const report = reconcile()({
    orders: [order('ORD-1001', 'vercel')],
    serverEvents: [capi('ORD-1001')],
    browserEvents: [{ eventId: 'ev_lq3k2_ab12', createdAt: new Date('2026-12-26T06:00:00Z') }],
    ownChannel: 'vercel',
    days,
  });
  assert.equal(report.totals.pixelOnlyEvents, 1);
  assert.deepEqual(report.pixelOnlyEventIds, ['ev_lq3k2_ab12']);
});

test('an order that never reached Meta makes Meta under-count, not over-count', () => {
  const report = reconcile()({
    orders: [order('ORD-1001', 'vercel'), order('ORD-1002', 'vercel')],
    serverEvents: [capi('ORD-1001')],
    ownChannel: 'vercel',
    days,
  });
  assert.equal(report.totals.ordersWithoutEvent, 1);
  assert.deepEqual(report.ordersWithoutEvent, ['ORD-1002']);
});

test('days are bucketed in the store calendar (Asia/Dhaka), and cancelled orders are shown', () => {
  // 20:00 UTC on the 26th is 02:00 on the 27th in Dhaka — the shop must count it on the 27th
  const report = reconcile()({
    orders: [
      order('ORD-1001', 'vercel', 'PENDING', '2026-12-26T06:00:00Z'),
      order('ORD-1002', 'vercel', 'CANCELLED', '2026-12-26T20:00:00Z'),
    ],
    serverEvents: [capi('ORD-1001'), capi('ORD-1002', '2026-12-26T20:00:00Z')],
    ownChannel: 'vercel',
    days: ['2026-12-26', '2026-12-27'],
  });
  const d26 = report.days.find((d) => d.date === '2026-12-26');
  const d27 = report.days.find((d) => d.date === '2026-12-27');
  assert.equal(d26.orders, 1);
  assert.equal(d26.purchaseEvents, 1);
  assert.equal(d27.orders, 1);
  assert.equal(d27.cancelled, 1);
  assert.equal(report.totals.cancelled, 1);
});
