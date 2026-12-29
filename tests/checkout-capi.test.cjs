const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const source = fs.readFileSync('app/api/checkout/route.ts', 'utf8');
const track = fs.readFileSync('app/api/track/event/route.ts', 'utf8');
const tracker = fs.readFileSync('app/order/success/tracker.tsx', 'utf8');
const store = fs.readFileSync('components/store.tsx', 'utf8');

test('Meta Purchase is dispatched after an order is committed, independent of TikTok', () => {
  assert.ok(source.indexOf('sendOrderPurchase(order.id') > source.indexOf('const order = result.order'));
  assert.match(source, /existingOnly: result\.reused/);
  assert.match(source, /sendTikTokEvent\(\{/);
  assert.match(source, /eventId: purchaseEventId \|\| `srv_purchase_\$\{order\.id\}`/);
  assert.ok(source.indexOf('if (result.reused) return') > source.indexOf('sendOrderPurchase'));
});

test('Meta browser event uses verified order code; TikTok retains the existing event ID', () => {
  // the pixel copy is suppressed when the server refused to send (localhost / preview), too
  assert.match(tracker, /eventId: eid, metaEventId: metaEventId \|\| undefined, skipMeta: pixelBlocked \|\| !metaEventId/);
  assert.match(store, /eventID: opts\?\.metaEventId \|\| eventId/);
  assert.match(tracker, /order_id: orderId/);
  assert.match(track, /SERVER_EVENTS\.includes\(name\) && name !== "Purchase"/);
  assert.match(track, /sendTikTokEvent\(\{/);
});

test('legacy orders keep their old pixel ID and read failures do not invent a new ID', async () => {
  const { loader } = require('./load-ts.cjs');
  const load = (findUnique) => loader({ './db': { db: { metaPurchaseDelivery: { findUnique } } } })('lib/meta-purchase-identity.ts').metaPurchaseEventId;
  assert.equal(await load(async () => ({ orderId: 1 }))(1, 'ORD-1001', 'old-eid'), 'ORD-1001');
  assert.equal(await load(async () => null)(1, 'ORD-1001', 'old-eid'), 'old-eid');
  assert.equal(await load(async () => { throw new Error('DB unavailable'); })(1, 'ORD-1001', 'old-eid'), null);
  const page = fs.readFileSync('app/order/success/page.tsx', 'utf8');
  assert.match(page, /metaPurchaseEventId\(order.id, order.code, eid\)/);
  assert.match(tracker, /skipMeta: pixelBlocked \|\| !metaEventId/);
});
