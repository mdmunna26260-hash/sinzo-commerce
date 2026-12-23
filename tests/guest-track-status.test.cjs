const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader } = require('./load-ts.cjs');
function setup(found = { code: 'ORD-1001', status: 'SHIPPED', name: 'hidden', total: 100 }) {
  let query, allow = true;
  const route = loader({
    '@/lib/db': { db: { order: { findFirst: async q => { query = q; return found; } } } },
    '@/lib/auth': { rateLimit: () => allow }, '@/lib/ua': { getClientIp: () => 'test' },
  })('app/api/track/status/route.ts');
  return { run: body => route.POST(new Request('https://store.test/api/track/status', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })), query: () => query, block: () => { allow = false; } };
}
test('status lookup normalizes phone and returns only code and status, no-store', async () => {
  const x = setup(); const r = await x.run({ code: 'ORD-1001', phone: '+880 1712345678' });
  assert.equal(r.status, 200); assert.match(r.headers.get('cache-control'), /no-store/);
  assert.deepEqual(await r.json(), { order: { code: 'ORD-1001', status: 'SHIPPED' } });
  assert.deepEqual(x.query(), { where: { id: 1, phone: '01712345678' }, select: { code: true, status: true } });
});
test('invalid and unknown lookups return same generic result, throttling runs first', async () => {
  const x = setup(null); const missing = await x.run({ code: 'ORD-1001', phone: '01712345678' });
  const invalid = await x.run({ code: 'bad', phone: '01712345678' });
  assert.equal(missing.status, 404); assert.equal(invalid.status, 404);
  assert.deepEqual(await missing.json(), await invalid.json());
  const tooLarge = await x.run({ code: 'ORD-999999999999999999999999', phone: '01712345678' });
  assert.equal(tooLarge.status, 404);
  x.block(); assert.equal((await x.run({ code: 'ORD-1001', phone: '01712345678' })).status, 429);
});
