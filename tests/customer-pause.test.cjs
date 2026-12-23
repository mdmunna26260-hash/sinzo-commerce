const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader } = require('./load-ts.cjs');

const mocks = {
  '@/lib/db': { db: {} }, './db': { db: {} },
  '@/lib/settings': {}, '@/lib/newsletter': {}, '@/lib/auth': {}, '@/lib/ua': {},
  '@/lib/customer-auth': {},
};

test('registration, password login and both Google entry points fail closed before database or networking', async () => {
  for (const [file, method] of [
    ['app/api/auth/register/route.ts', 'POST'], ['app/api/auth/login/route.ts', 'POST'],
    ['app/api/auth/google/route.ts', 'GET'], ['app/api/auth/google/callback/route.ts', 'GET'],
  ]) {
    const route = loader(mocks)(file);
    const response = await route[method](new Request('https://store.test/' + file, { method }));
    assert.equal(response.status, 503, file);
    assert.match((await response.json()).error, /temporarily unavailable/i);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('set-cookie'), null);
  }
});

test('old signed session cannot read profile or mutate phone/email', async () => {
  let queries = 0;
  const db = { customer: { findUnique: async () => { queries++; }, update: async () => { queries++; } } };
  const load = loader({ '@/lib/db': { db }, './db': { db } });
  const auth = load('lib/customer-auth.ts');
  const token = auth.createCustomerToken({ id: 7, phone: '01712345678', name: 'Test' });
  const cookie = 'sz_customer=' + encodeURIComponent(token);
  const me = await load('app/api/auth/me/route.ts').GET(new Request('https://store.test/api/auth/me', { headers: { cookie } }));
  const update = await load('app/api/account/update/route.ts').POST(new Request('https://store.test/api/account/update', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ phone: '01812345678', email: 'test@example.test' }) }));
  assert.equal(me.status, 401);
  assert.equal(update.status, 401);
  assert.equal(queries, 0);
});
