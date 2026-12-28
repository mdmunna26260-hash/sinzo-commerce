const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader } = require('./load-ts.cjs');
const fs = require('node:fs');

/* Steadfast → website courier status.
   Two layers are exercised:
   • lib/steadfast.ts against real documented payloads (the mapping and the trail reader)
   • lib/courier-tracking.ts end-to-end, with a fake courier API behind global.fetch, so the
     merge (status + trail), the stored-snapshot fallback and the order writes are all real. */

const settings = { courier: { apiUrl: 'https://courier.invalid', apiKey: 'k1', secretKey: 's1' } };
const loadSteadfast = () => loader({ './settings': { getSettings: async () => settings, envFallback: (x) => x } })('lib/steadfast.ts');

test('every documented Steadfast status has a customer-facing label, tone and phase', () => {
  const api = loadSteadfast();
  const cases = [
    // [raw, label, tone, phase]
    ['in_review', 'Pending — Picked Up Soon', 'info', 0],
    ['pending', 'Pending', 'info', 0],
    ['hold', 'On Hold', 'warn', 0],
    ['picked_up', 'Picked Up', 'info', 1],
    ['in_transit', 'In Transit', 'info', 2],
    ['out_for_delivery', 'Out for Delivery', 'info', 3],
    ['delivered', 'Delivered', 'ok', 4],
    ['partial_delivered', 'Partially Delivered', 'warn', 4],
    // rider marked it, Steadfast has not confirmed — must not read as a finished delivery
    ['delivered_approval_pending', 'Delivered — awaiting courier confirmation', 'warn', 4],
    ['partial_delivered_approval_pending', 'Partially delivered — awaiting confirmation', 'warn', 3],
    ['cancelled_approval_pending', 'Cancelled — awaiting courier confirmation', 'warn', 'cancelled'],
    ['unknown_approval_pending', 'Outcome not confirmed yet', 'warn', null],
    ['cancelled', 'Cancelled', 'bad', 'cancelled'],
    ['exceptional', 'Exception at courier — contact support', 'bad', 'cancelled'],
    ['unknown', 'Status Unknown — Contact Support', 'warn', null],
    // the return journey used to fall through to the generic word-salad branch
    ['cancelled_return_processing', 'Coming back to the shop', 'warn', 'returning'],
    ['cancelled_return_rider_assigned', 'Return rider assigned', 'warn', 'returning'],
    ['cancelled_return_received', 'Returned — parcel back at the shop', 'bad', 'returning'],
    ['partial_delivered_return_received', 'Returned — parcel back at the shop', 'bad', 'returning'],
  ];
  for (const [raw, label, tone, phase] of cases) {
    assert.equal(api.mapSteadfastStatus(raw).label, label, raw);
    assert.equal(api.mapSteadfastStatus(raw).tone, tone, raw);
    assert.equal(api.courierPhase(raw), phase, raw);
  }
  // Unknown wording never invents a position on the rail, and empty input is not "Delivered".
  assert.equal(api.courierPhase('some_new_status'), null);
  assert.equal(api.mapSteadfastStatus('').label, 'Unknown');
  assert.equal(api.mapSteadfastStatus(null).tone, 'info');
  assert.equal(api.courierPhase(''), null);
});

test('the invoice trail is read from every shape Steadfast uses, oldest first, with no customer data', () => {
  const api = loadSteadfast();
  const documented = {
    status: 200,
    tracking: [
      { consignment_id: 1424107, tracking_type: 2, text: 'Parcel received at Dhanmondi hub.', created_at: '2026-12-21 11:00:00' },
      { consignment_id: 1424107, tracking_type: 1, text: 'Consignment created by Sender(API).', created_at: '2026-12-20 10:00:00' },
    ],
  };
  const live = api.readLiveStatus(documented);
  assert.equal(live.raw, null);
  assert.equal(live.events.length, 2);
  // sorted into a journey even though the API sent the newest first
  assert.match(live.events[0].label, /Consignment created/);
  assert.match(live.events[1].label, /Dhanmondi/);
  assert.equal(live.events[1].at, '2026-12-21 11:00:00');
  assert.equal(live.updatedAt, '2026-12-21 11:00:00');

  // some builds answer with the bare array instead of a wrapper
  const bare = api.readLiveStatus([{ text: 'In transit to Sylhet', created_at: '2026-12-22 09:00:00' }]);
  assert.equal(bare.events.length, 1);
  assert.equal(bare.label, 'In transit to Sylhet');

  // the same payloads also carry the recipient; nothing of it may reach a public page
  const leaky = {
    status: 200,
    delivery_status: 'in_transit',
    consignment_id: 99,
    recipient_name: 'Jahid Hasan',
    recipient_phone: '01712345678',
    recipient_address: 'House 17/1, Road 3/A, Dhanmondi',
    tracking_history: [{ status: 'in_transit', date: '2026-12-22 09:00:00', location: 'Dhaka', recipient_phone: '01712345678' }],
  };
  const safe = api.readLiveStatus(leaky);
  const printed = JSON.stringify(safe);
  for (const secret of ['Jahid', '01712345678', 'House 17/1']) assert.equal(printed.includes(secret), false, secret);
  assert.equal(safe.phase, 2);
  assert.equal(safe.label, 'In Transit');
});

/* ── end-to-end through lib/courier-tracking with a fake courier ───────────── */

function harness({ fetchImpl, order, extraDb = {}, updateOrder } = {}) {
  const calls = [];
  const writes = [];
  const db = {
    order: {
      update: async ({ where, data }) => { writes.push({ where, data }); return { id: where.id, ...data }; },
      ...(extraDb.order || {}),
    },
    setting: { findUnique: async () => null, upsert: async () => ({}), ...(extraDb.setting || {}) },
  };
  const mocks = {
    './settings': { getSettings: async () => settings, envFallback: (x) => x },
    './db': { db },
    './courier-booking': { bookedCourierAccount: async () => 'primary' },
    './order-mutations': { updateOrder: async (id, body, actor) => { calls.push(['updateOrder', id, body, actor]); if (updateOrder) return updateOrder(id, body, actor); return { order: { id, ...body } }; } },
    './auth': { logAudit: async (...args) => { calls.push(['audit', ...args]); } },
    './notify': { emailCustomerStatus: async (...args) => { calls.push(['email', ...args]); } },
  };
  const prev = global.fetch;
  global.fetch = async (url, opts) => {
    calls.push(['fetch', String(url)]);
    if (!fetchImpl) throw new Error('network down');
    return fetchImpl(String(url), opts);
  };
  const api = loader(mocks)('lib/courier-tracking.ts');
  return { api, calls, writes, restore: () => { global.fetch = prev; } };
}

const json = (body, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });

test('live status and the trail are merged: status word from the courier, steps from the invoice', async () => {
  const order = { id: 7, code: 'ORD-1007', status: 'SHIPPED', courierName: 'Steadfast (Account 1)', courierConsignmentId: '4242', courierStatus: 'in_review', courierTracking: '{"tracking_code":"TRK-7"}' };
  const h = harness({
    order,
    fetchImpl: (url) => {
      if (url.includes('/status_by_cid/4242')) return json({ status: 200, delivery_status: 'in_transit' });
      if (url.includes('/trackings_by_invoice/ORD-1007')) return json({ status: 200, tracking: [{ text: 'Picked up from the shop.', created_at: '2026-12-25 09:00:00' }, { text: 'Reached Dhaka hub.', created_at: '2026-12-26 09:00:00' }] });
      throw new Error('unexpected ' + url);
    },
  });
  try {
    const live = await h.api.liveForOrder(order);
    assert.equal(live.snapshot.raw, 'in_transit');
    assert.equal(live.snapshot.label, 'In Transit');
    assert.equal(live.snapshot.phase, 2);
    assert.equal(live.snapshot.source, 'consignment');
    assert.equal(live.snapshot.events.length, 2); // the timeline the single-word endpoint cannot give
    assert.equal(live.snapshot.events[1].label, 'Reached Dhaka hub.');
    assert.equal(live.snapshot.trackingCode, 'TRK-7');
    assert.equal(live.snapshot.consignmentId, '4242');
    // one status call + one trail call, both with the recorded account's credentials
    assert.equal(h.calls.filter((c) => c[0] === 'fetch').length, 2);
  } finally { h.restore(); }
});

test('an unreachable courier falls back to the stored snapshot instead of an empty card', async () => {
  const stored = JSON.stringify({ tracking_code: 'TRK-8', szLive: { raw: 'picked_up', label: 'Picked Up', tone: 'info', phase: 1, events: [{ label: 'Picked up from the shop.', at: '2026-12-24 09:00:00', location: null }], trackingCode: 'TRK-8', consignmentId: '88', updatedAt: '2026-12-24 09:00:00', source: 'consignment', syncedAt: '2026-12-24T09:10:00.000Z' } });
  const order = { id: 8, code: 'ORD-1008', status: 'SHIPPED', courierConsignmentId: '88', courierStatus: 'picked_up', courierTracking: stored };
  const h = harness({ order, fetchImpl: () => { throw new Error('courier down'); } });
  try {
    const live = await h.api.liveForOrder(order);
    assert.equal(live.snapshot.source, 'stored');
    assert.equal(live.snapshot.label, 'Picked Up');
    assert.equal(live.snapshot.events.length, 1); // last real trail survives an outage
    assert.equal(live.snapshot.syncedAt, '2026-12-24T09:10:00.000Z');
    // and a stored answer is never presented as live by the sync
    const sync = await h.api.syncOrderCourier(order, 'tester');
    assert.equal(sync.ok, false);
    assert.equal(sync.changed, false);
    assert.equal(h.calls.some((c) => c[0] === 'updateOrder'), false);
  } finally { h.restore(); }
});

test('an order nobody booked is answered from the order row with no outbound call', async () => {
  const order = { id: 9, code: 'ORD-1009', status: 'PENDING', courierTracking: null };
  const h = harness({ order });
  try {
    const live = await h.api.liveForOrder(order);
    assert.equal(live.snapshot, null);
    assert.equal(h.calls.some((c) => c[0] === 'fetch'), false);
  } finally { h.restore(); }
});

test('delivered goes through updateOrder (atomic stock), return-received restores the parcel', async () => {
  const base = { id: 11, code: 'ORD-1011', status: 'SHIPPED', email: 'buyer@example.invalid', name: 'Buyer', total: 1200, area: 'INSIDE_DHAKA', courierConsignmentId: '5151', courierStatus: 'in_transit', courierTracking: '{"tracking_code":"TRK-11"}' };
  // delivered
  let h = harness({ order: base, fetchImpl: (url) => url.includes('/trackings_by_invoice/') ? json({ status: 200, tracking: [] }) : json({ status: 200, delivery_status: 'delivered' }) });
  try {
    const r = await h.api.syncOrderCourier(base, 'tester');
    assert.equal(r.ok, true);
    assert.equal(r.changed, true);
    assert.equal(r.orderStatus, 'DELIVERED');
    const write = h.calls.find((c) => c[0] === 'updateOrder');
    assert.equal(write[2].status, 'DELIVERED');
    assert.equal(write[2].paymentStatus, 'PAID');
    assert.equal(write[3], 'tester');
    assert.equal(JSON.parse(write[2].courierTracking).tracking_code, 'TRK-11'); // booking payload preserved
    assert.equal(JSON.parse(write[2].courierTracking).szLive.raw, 'delivered');
  } finally { h.restore(); }

  // courier handed the parcel back after a cancellation
  h = harness({
    order: { ...base, courierStatus: 'cancelled' },
    fetchImpl: (url) => {
      if (url.includes('/status_by_cid/')) return json({ status: 200, delivery_status: 'cancelled' });
      if (url.includes('/status_with_return_status_by_cid/')) return json({ status: 200, delivery_status: 'cancelled_return_received' });
      return json({ status: 200, tracking: [] });
    },
  });
  try {
    const r = await h.api.syncOrderCourier({ ...base, courierStatus: 'cancelled' }, 'tester');
    assert.equal(r.orderStatus, 'RETURNED');
    const write = h.calls.find((c) => c[0] === 'updateOrder');
    assert.equal(write[2].status, 'RETURNED');
    assert.equal(write[2].courierStatus, 'cancelled_return_received');
    // no payment status is touched on a return
    assert.equal(write[2].paymentStatus, undefined);
  } finally { h.restore(); }
});

test('a moving parcel is stored, and the customer is emailed only on the real transition', async () => {
  const order = { id: 12, code: 'ORD-1012', status: 'SHIPPED', email: 'buyer@example.invalid', name: 'Buyer', total: 900, area: 'OUTSIDE_DHAKA', courierConsignmentId: '6161', courierStatus: 'in_review', courierTracking: '{}' };
  const h = harness({ order, fetchImpl: (url) => url.includes('/trackings_by_invoice/') ? json({ status: 200, tracking: [] }) : json({ status: 200, delivery_status: 'in_transit' }) });
  try {
    const r = await h.api.syncOrderCourier(order, 'tester');
    assert.equal(r.ok, true);
    assert.equal(r.changed, true);
    assert.equal(r.orderStatus, 'SHIPPED'); // the order itself stays SHIPPED; only the parcel moved
    const email = h.calls.find((c) => c[0] === 'email');
    assert.equal(email[1], 'buyer@example.invalid');
    assert.equal(email[3].code, 'ORD-1012');
    assert.equal(email[4], 'shipped');
    assert.equal(h.writes.length, 1);
    assert.equal(h.writes[0].data.courierStatus, 'in_transit');
    assert.equal(JSON.parse(h.writes[0].data.courierTracking).szLive.label, 'In Transit');

    // same status again → no second email, no rewrite of the status word
    const again = await h.api.syncOrderCourier({ ...order, courierStatus: 'in_transit' }, 'tester');
    assert.equal(again.changed, false);
    assert.equal(h.calls.filter((c) => c[0] === 'email').length, 1);
  } finally { h.restore(); }
});

test('the batch rotates through open parcels with a cursor and never stops on one failure', async () => {
  let cursor = null; let upserted = null;
  const rows = [
    { id: 21, code: 'ORD-21', status: 'SHIPPED', courierConsignmentId: '21', courierStatus: 'in_review', courierTracking: '{}' },
    { id: 22, code: 'ORD-22', status: 'SHIPPED', courierConsignmentId: '22', courierStatus: 'in_review', courierTracking: '{}' },
  ];
  const seenWhere = [];
  const h = harness({
    fetchImpl: (url) => {
      if (url.includes('/status_by_cid/22')) throw new Error('courier 500');
      if (url.includes('/trackings_by_invoice/')) throw new Error('no trail');
      return json({ status: 200, delivery_status: 'delivered' });
    },
    extraDb: {
      setting: {
        findUnique: async () => (cursor == null ? null : { value: String(cursor) }),
        upsert: async (args) => { upserted = args; return {}; },
      },
      order: {
        findMany: async ({ where, take }) => {
          seenWhere.push(where);
          const open = rows.filter((r) => (where.id?.gt != null ? r.id > where.id.gt : r.id <= (where.id?.lte ?? Infinity)));
          return open.slice(0, take);
        },
      },
    },
  });
  try {
    const first = await h.api.syncOpenCourierOrders({ limit: 5, actor: 'cron' });
    assert.equal(first.checked, 2);
    assert.equal(first.delivered, 1); // ORD-21
    assert.equal(first.failed, 1);    // ORD-22 courier error is counted, not thrown
    assert.equal(upserted.create.value, '22'); // cursor advanced to the last parcel looked at
    assert.equal(seenWhere[0].channel, 'vps'); // only this deployment's own orders
    assert.equal(seenWhere[0].status.notIn.includes('DELIVERED'), true);
    // second run starts after the cursor and wraps around to the beginning
    cursor = 22;
    const second = await h.api.syncOpenCourierOrders({ limit: 5, actor: 'cron' });
    const afterCursor = seenWhere.find((w) => w.id && w.id.gt === 22);
    assert.ok(afterCursor, 'the run after the cursor must start past it');
    assert.equal(second.checked, 2);
  } finally { h.restore(); }
});

test('the snapshot round-trips, keeps the booking payload and caps a pathological trail', async () => {
  const h = harness({});
  const events = Array.from({ length: 60 }, (_, i) => ({ label: 'Step ' + i, at: '2026-12-26 10:' + String(i).padStart(2, '0') + ':00', location: null }));
  const merged = h.api.withSnapshot('{"tracking_code":"TRK-1","consignment_id":5}', {
    raw: 'in_transit', label: 'In Transit', tone: 'info', phase: 2, events,
    trackingCode: 'TRK-1', consignmentId: '5', updatedAt: null, source: 'consignment', syncedAt: '2026-12-26T10:00:00.000Z',
  });
  const parsed = JSON.parse(merged);
  assert.equal(parsed.tracking_code, 'TRK-1');
  assert.equal(parsed.szLive.events.length, 20);
  const back = h.api.readSnapshot(merged);
  assert.equal(back.label, 'In Transit');
  assert.equal(back.source, 'stored');
  assert.equal(back.events.length, 20);
  // junk never crashes a tracking page
  assert.equal(h.api.readSnapshot('{not json'), null);
  assert.equal(h.api.readSnapshot('{"szLive":"nope"}'), null);
  assert.equal(h.api.readSnapshot(null), null);
});

test('the cron endpoint is scheduler-only, and the admin button needs the orders permission', async () => {
  const env = { NODE_ENV: 'test', SESSION_SECRET: 'unit-test-only-session-secret', CRON_SECRET: 'x'.repeat(40) };
  const make = (cron) => {
    const mocks = {
      'next/server': { NextResponse: { json: (body, opts = {}) => ({ body, status: opts.status || 200 }) } },
      '@/lib/cron-auth': cron,
      '@/lib/admin-guard': { requirePerm: async () => ({ res: { body: { error: 'Unauthorized' }, status: 401 } }) },
      '@/lib/auth': { rateLimit: () => true },
      '@/lib/courier-tracking': { syncOpenCourierOrders: async () => ({ ok: true, configured: true, checked: 0, changed: 0, delivered: 0, returned: 0, failed: 0, rows: [] }) },
    };
    return loader(mocks, env);
  };
  const real = loader({}, env)('lib/cron-auth.ts');
  const route = make({ isCronRequest: real.isCronRequest })('app/api/cron/courier-sync/route.ts');
  const bare = await route.GET(new Request('http://localhost/api/cron/courier-sync'));
  assert.equal(bare.status, 401);
  const wrong = await route.GET(new Request('http://localhost/api/cron/courier-sync', { headers: { authorization: 'Bearer ' + 'y'.repeat(40) } }));
  assert.equal(wrong.status, 401);
  const ok = await route.GET(new Request('http://localhost/api/cron/courier-sync', { headers: { authorization: 'Bearer ' + 'x'.repeat(40) } }));
  assert.equal(ok.status, 200);
  assert.equal(ok.body.ok, true);

  const adminRoute = loader({
    'next/server': { NextResponse: { json: (body, opts = {}) => ({ body, status: opts.status || 200 }) } },
    '@/lib/admin-guard': { requirePerm: async () => ({ res: { body: { error: 'Unauthorized' }, status: 401 } }) },
    '@/lib/auth': { rateLimit: () => true },
    '@/lib/courier-tracking': { syncOpenCourierOrders: async () => ({ ok: true }) },
  }, env)('app/api/admin/courier-sync/route.ts');
  const denied = await adminRoute.POST(new Request('http://localhost/api/admin/courier-sync', { method: 'POST' }));
  assert.equal(denied.status, 401);
});

test('a weak CRON_SECRET never authorises a sync run', () => {
  const weak = loader({}, { NODE_ENV: 'test', SESSION_SECRET: 'unit-test-only-session-secret', CRON_SECRET: 'change-me' })('lib/cron-auth.ts');
  const req = new Request('http://localhost', { headers: { authorization: 'Bearer change-me' } });
  assert.equal(weak.isCronRequest(req), false);
  const none = loader({}, { NODE_ENV: 'test', SESSION_SECRET: 'unit-test-only-session-secret' })('lib/cron-auth.ts');
  assert.equal(none.isCronRequest(new Request('http://localhost', { headers: { authorization: 'Bearer ' + 'x'.repeat(40) } })), false);
});

test('the sync worker is shipped in the image and reachable as a compose service', () => {
  // A missing COPY is invisible until the scheduler runs on the server: the image builds, the
  // shop serves, and only `node scripts/courier-worker.js` answers ENOENT.
  const dockerfile = fs.readFileSync('Dockerfile', 'utf8');
  assert.match(dockerfile, /COPY --from=builder \/app\/scripts\/courier-worker\.js \.\/scripts\/courier-worker\.js/);
  const compose = fs.readFileSync('docker-compose.yml', 'utf8');
  assert.match(compose, /\n  courier:\n/);
  assert.match(compose, /profiles: \["courier"\]/);           // never starts without being asked
  assert.match(compose, /command: \["node", "scripts\/courier-worker\.js"\]/);
  assert.match(compose, /COURIER_SYNC_API_URL: http:\/\/app:3000\/api\/cron\/courier-sync/);
  assert.match(compose, /CRON_SECRET: \$\{CRON_SECRET:\?/);    // fails loudly instead of looping
  // The worker refuses to start without a real secret, and can run one pass for cron.
  const worker = fs.readFileSync('scripts/courier-worker.js', 'utf8');
  assert.match(worker, /secret\.length < 32/);
  assert.match(worker, /--once/);
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  assert.equal(typeof pkg.scripts['courier:worker'], 'string');
  assert.equal(typeof pkg.scripts['courier:sync'], 'string');
  const docs = fs.readFileSync('docs/courier-tracking.md', 'utf8');
  assert.match(docs, /--profile courier/);
});
