const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const source = fs.readFileSync('app/api/checkout/route.ts', 'utf8');
const track = fs.readFileSync('app/api/track/event/route.ts', 'utf8');
const checkout = fs.readFileSync('app/checkout/page.tsx', 'utf8');
const store = fs.readFileSync('components/store.tsx', 'utf8');

test('Meta Purchase is dispatched after an order is committed, independent of TikTok', () => {
  assert.ok(source.indexOf('sendOrderPurchase(order.id') > source.indexOf('const order = result.order'));
  assert.match(source, /existingOnly: result\.reused/);
  assert.match(source, /sendTikTokEvent\(\{/);
  assert.match(source, /eventId: purchaseEventId \|\| `srv_purchase_\$\{order\.id\}`/);
  assert.ok(source.indexOf('if (result.reused) return') > source.indexOf('sendOrderPurchase'));
});

test('browser Purchase fires from checkout with the shared order-code ID; TikTok retains the checkout event ID', () => {
  // Fired only after the server confirms the committed order, never on a reused checkout.
  assert.match(checkout, /if \(!j\.reused\) \{[\s\S]*?trackEvent\("Purchase", \{/);
  assert.match(checkout, /metaEventId: String\(j\.code \|\| ""\) \|\| undefined/);
  assert.match(checkout, /order_id: String\(j\.code \|\| ""\)/);
  assert.match(checkout, /eventId, metaEventId:/);
  assert.match(store, /eventID: opts\?\.metaEventId \|\| eventId/);
  assert.match(track, /SERVER_EVENTS\.includes\(name\) && name !== "Purchase"/);
  assert.match(track, /sendTikTokEvent\(\{/);
});

test('success page no longer fires Purchase (no tracker, no identity resolver)', () => {
  const page = fs.readFileSync('app/order/success/page.tsx', 'utf8');
  assert.doesNotMatch(page, /PurchaseTracker|metaPurchaseEventId/);
  assert.equal(fs.existsSync('app/order/success/tracker.tsx'), false);
  assert.equal(fs.existsSync('lib/meta-purchase-identity.ts'), false);
});

test('checkout response carries server-verified contents for the browser Purchase', () => {
  assert.match(source, /contentIds: contents\.map\(\(c\) => c\.id\)/);
  assert.match(source, /numItems: orderItems\.reduce/);
});
