const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader } = require('./load-ts.cjs');

function fixture(behavior, status = 'PENDING') {
  const claims = new Set();
  let requests = 0;
  const order = { id: 1, code: 'INV-1', status, courierConsignmentId: null };
  const db = {
    setting: {
      async create({data}) { if (claims.has(data.key)) throw Object.assign(new Error('unique'), {code: 'P2002'}); claims.add(data.key); },
      async deleteMany({where}) { claims.delete(where.key); },
    },
    order: {
      async findUnique() { return {...order}; },
      async update({data}) { Object.assign(order, data); },
      async updateMany({where, data}) { if (order.status === where.status) Object.assign(order, data); },
    },
  };
  const book = loader({'./db': {db}, './steadfast': {createConsignment: async () => { requests++; return behavior(); }}})('lib/courier-booking.ts').bookCourierOrder;
  return {book, claims, order, requests: () => requests};
}

test('concurrent booking calls share a durable unique claim', async () => {
  let release; const wait = new Promise(r => {release = r});
  const f = fixture(async () => {await wait; return {ok:true, configured:true, data:{consignment_id:42}}});
  const first = f.book(1);
  await new Promise(r => setImmediate(r));
  const second = await f.book(1);
  assert.equal(second.ok, false); assert.equal(f.requests(), 1);
  release(); assert.equal((await first).ok, true); assert.equal(f.order.courierConsignmentId, '42');
  assert.equal(f.claims.size, 1);
});

test('uncertain courier outcome is not retried', async () => {
  const f = fixture(async () => ({ok:false, configured:true, error:'timeout'}));
  assert.match((await f.book(1)).error, /uncertain/);
  assert.equal((await f.book(1)).ok, false); assert.equal(f.requests(), 1); assert.equal(f.claims.size, 1);
});

test('safe preflight failure releases claim, and closed orders never call courier', async () => {
  const f = fixture(async () => ({ok:false, configured:false, safeToRetry:true, error:'not configured'}));
  await f.book(1); await f.book(1); assert.equal(f.requests(), 2); assert.equal(f.claims.size, 0);
  for (const status of ['DELIVERED','CANCELLED','RETURNED']) {
    const closed = fixture(async () => ({ok:true}), status);
    assert.equal((await closed.book(1)).ok, false); assert.equal(closed.requests(), 0); assert.equal(closed.claims.size, 0);
  }
});

test('a process crash after dispatch leaves the claim in place', async () => {
  const f = fixture(async () => {throw new Error('connection lost')});
  await assert.rejects(f.book(1)); assert.equal(f.claims.size, 1);
  assert.equal((await f.book(1)).ok, false); assert.equal(f.requests(), 1);
});
