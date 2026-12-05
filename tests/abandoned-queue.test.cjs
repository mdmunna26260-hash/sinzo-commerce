const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { loader } = require('./load-ts.cjs');
const queue = loader()('lib/abandoned-queue.ts');

test('queue means open, not recovered or converted, and inactive for at least 45 minutes', () => {
  const now = Date.UTC(2026, 0, 1, 12);
  const where = queue.abandonedQueueWhere(now);
  assert.equal(where.checkoutStatus, 'OPEN');
  assert.equal(where.recovered, false);
  assert.equal(where.convertedOrderId, null);
  assert.equal(where.updatedAt.lte.getTime(), now - 45 * 60 * 1000);
  const matches = r => r.checkoutStatus === where.checkoutStatus && r.recovered === where.recovered && r.convertedOrderId === where.convertedOrderId && r.updatedAt <= where.updatedAt.lte;
  const base = { checkoutStatus: 'OPEN', recovered: false, convertedOrderId: null, updatedAt: new Date(now - 45 * 60 * 1000) };
  assert.ok(matches(base));
  assert.ok(!matches({ ...base, updatedAt: new Date(now - 45 * 60 * 1000 + 1) }));
  assert.ok(!matches({ ...base, checkoutStatus: 'CONVERTED' }));
  assert.ok(!matches({ ...base, checkoutStatus: 'RECOVERED' }));
  assert.ok(!matches({ ...base, recovered: true })); // legacy records
  assert.ok(!matches({ ...base, convertedOrderId: 3 }));
});

test('paging rejects invalid or unreasonable inputs', () => {
  for (const input of [undefined, '', '0', '-1', '1.1', '1e4', '9999999', 'abc']) assert.equal(queue.abandonedPage(input), 1);
  assert.equal(queue.abandonedPage('2'), 2);
  assert.equal(queue.abandonedPage(['3']), 3);
  assert.equal(queue.ABANDONED_PAGE_SIZE, 50);
});

function endpoint(authorized = true, fails = false) {
  const queries = [];
  const mocks = {
    'next/server': { NextResponse: { json(body, opts = {}) { return { body, status: opts.status || 200, headers: opts.headers || {} }; } } },
    '@/lib/db': { db: { abandonedCheckout: { count: async q => { queries.push(q); if (fails) throw Error('DB failed'); return 72; } } } },
    '@/lib/admin-guard': { requirePerm: async (perm) => { assert.equal(perm, 'marketing'); return authorized ? { user: {} } : { res: { status: 403 } }; } },
  };
  return { api: loader(mocks)('app/api/admin/abandoned/count/route.ts'), queries };
}
test('badge endpoint is permission-checked, uncapped, private and uses the queue filter', async () => {
  const denied = endpoint(false); assert.equal((await denied.api.GET({})).status, 403); assert.equal(denied.queries.length, 0);
  const ok = endpoint(); const response = await ok.api.GET({});
  assert.equal(response.body.count, 72); assert.equal(response.headers['Cache-Control'], 'private, no-store');
  assert.equal(ok.queries[0].where.checkoutStatus, 'OPEN'); assert.equal(ok.queries[0].where.convertedOrderId, null);
  assert.equal(ok.queries[0].where.recovered, false); assert.ok(ok.queries[0].where.updatedAt.lte instanceof Date);
  assert.equal('take' in ok.queries[0], false);
  const failed = endpoint(true, true); assert.equal((await failed.api.GET({})).status, 500);
});

test('list uses same uncapped count and paginated DB filter; count is not a recovery percentage', () => {
  const page = fs.readFileSync('app/admin/(panel)/marketing/page.tsx', 'utf8');
  const client = fs.readFileSync('app/admin/(panel)/marketing/client.tsx', 'utf8');
  assert.match(page, /findMany\(\{ where,.*skip:.*take: ABANDONED_PAGE_SIZE/);
  assert.match(page, /count\(\{ where \}\)/);
  assert.doesNotMatch(client, /Recovery Rate/);
  assert.match(client, /does not create an order/);
  assert.match(client, /no saved activity for 45 minutes/);
  const nav = fs.readFileSync('components/admin/quick-navigation.tsx', 'utf8');
  assert.match(nav, /item.permission === "marketing" && abandonedCount !== null/);
});

test('marketing server renders only the requested page using the same queue predicate for list and total', async () => {
  const ts = require('typescript');
  const calls = [];
  const when = new Date('2026-01-01T00:00:00Z');
  const mockDb = {
    abandonedCheckout: {
      findMany: async q => { calls.push(['list', q]); return [{ id: 123, phone: '01700000000', name: 'Customer', address: '', email: null, cartJson: '[]', captureKeyHash: 'x', recoveryError: null, recoveryAttemptedAt: null, convertedOrderId: null, total: 150, checkoutStatus: 'OPEN', recovered: false, recoveryEmailedAt: null, updatedAt: when }]; },
      count: async q => { calls.push(['count', q]); return 73; },
    },
    order: { groupBy: async () => [] },
  };
  const mocks = {
    '@/lib/db': { db: mockDb },
    '@/lib/settings': { getSettings: async () => ({}), envFallback: x => x },
    './client': { __esModule: true, default: 'MarketingClient' },
    '@/lib/abandoned-cart': { displaySavedItems: () => [] },
    '@/lib/abandoned-queue': queue,
    '@/lib/auth': { requireAdmin: async (_search, permission) => assert.equal(permission, 'marketing') },
    '@/lib/db-ensure': { ensureExtraTables: async () => {} },
  };
  const code = ts.transpileModule(fs.readFileSync('app/admin/(panel)/marketing/page.tsx', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)(id => mocks[id] || require(id), module, module.exports);
  const node = await module.exports.default({ searchParams: Promise.resolve({ page: '2' }) });
  assert.equal(node.props.page, 2); assert.equal(node.props.totalAbandoned, 73);
  assert.equal(node.props.abandoned.length, 1);
  const list = calls.find(([type]) => type === 'list')[1];
  const count = calls.find(([type]) => type === 'count')[1];
  assert.equal(list.skip, 50); assert.equal(list.take, 50); assert.equal(list.where, count.where);
  assert.deepEqual(list.orderBy, [{ updatedAt: 'desc' }, { id: 'desc' }]);
});
