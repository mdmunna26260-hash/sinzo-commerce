/* Checkout risk engine (lib/risk.ts). It runs on every order, so the rules are tested here
   with an in-memory db instead of a live one: velocity windows, the blacklist (phone / ip /
   address) and — the one that used to be wrong — a blacklisted SHARED ip, which must never
   block everyone behind the same NAT. */
const { test } = require('node:test');
const assert = require('node:assert/strict');

function makeDb(seed = {}) {
  const orders = seed.orders || [];
  const blacklist = [...(seed.blacklist || [])];
  const created = [];
  const audits = [];
  const matches = (order, where = {}) => {
    if (where.phone && order.phone !== where.phone) return false;
    if (where.ip && order.ip !== where.ip) return false;
    if (where.status?.in && !where.status.in.includes(order.status)) return false;
    if (where.createdAt?.gte && !(order.createdAt >= where.createdAt.gte)) return false;
    return true;
  };
  return {
    orders, blacklist, created, audits,
    order: { count: async ({ where }) => orders.filter((o) => matches(o, where)).length },
    blacklist: {
      findFirst: async ({ where }) => blacklist.find((b) => b.type === where.type && b.value === where.value) || null,
      findMany: async ({ where }) => blacklist.filter((b) => !where?.type || b.type === where.type),
      create: async ({ data }) => { created.push(data); blacklist.push(data); return data; },
    },
    auditLog: { create: async ({ data }) => { audits.push(data); return data; } },
  };
}

const load = (db) => {
  const { loader } = require('./load-ts.cjs');
  return loader({ './db': { db } })('lib/risk.ts');
};
const minutesAgo = (n) => new Date(Date.now() - n * 60_000);
const CFG = { enabled: true, velocityMaxOrders: 9, velocityWindowMinutes: 10, maxOrdersPerHourPerPhone: 3, highRiskCancelCount: 3 };

test('a disabled rule is LOW with no flags, whatever the data says', async () => {
  const db = makeDb({ blacklist: [{ type: 'PHONE', value: '01711111111' }] });
  const { assessRisk } = load(db);
  assert.deepEqual(await assessRisk({ phone: '01711111111', address: 'x', ip: '203.0.113.9' }, { enabled: false }), { level: 'LOW', flags: [] });
});

test('blacklisted phone or address is CRITICAL; a clean new phone is LOW', async () => {
  const db = makeDb({ blacklist: [
    { type: 'PHONE', value: '01711111111' },
    { type: 'ADDRESS', value: 'House 12, Road 5, Dhanmondi' },
  ] });
  const { assessRisk } = load(db);
  const phone = await assessRisk({ phone: '01711111111', address: '', ip: '203.0.113.9' }, CFG);
  assert.equal(phone.level, 'CRITICAL');
  assert.ok(phone.flags.includes('blacklisted-phone'));

  // matching is normalized (case + punctuation), and it is a SUBSTRING match on the normalized
  // string — a shipping address that contains the blacklisted pin is caught
  const address = await assessRisk({ phone: '01799999999', address: 'Flat 3B, HOUSE-12, road 5, dhanmondi, Dhaka', ip: '203.0.113.9' }, CFG);
  assert.equal(address.level, 'CRITICAL');
  assert.ok(address.flags.includes('blacklisted-address'));

  const clean = await assessRisk({ phone: '01799999999', address: 'Banani, Dhaka', ip: '203.0.113.9' }, CFG);
  assert.equal(clean.level, 'LOW');
  assert.deepEqual(clean.flags, ['new-phone']);
});

test('a blacklisted SHARED ip is ignored, not a CRITICAL for the whole NAT', async () => {
  for (const ip of ['127.0.0.1', '192.168.1.5', '10.1.2.3', '172.20.0.9', '0.0.0.0']) {
    const db = makeDb({ blacklist: [{ type: 'IP', value: ip }] });
    const { assessRisk } = load(db);
    const r = await assessRisk({ phone: '01799999999', address: 'Banani, Dhaka', ip }, CFG);
    assert.notEqual(r.level, 'CRITICAL', ip + ' must not be CRITICAL');
    assert.ok(r.flags.some((f) => f.startsWith('ip-blacklist-ignored')), ip + ' should be reported as ignored');
    assert.ok(!r.flags.includes('blacklisted-ip'), ip + ' must not claim a real ip blacklist hit');
  }
  // ...but a public ip that is listed still blocks
  const db = makeDb({ blacklist: [{ type: 'IP', value: '203.0.113.9' }] });
  const { assessRisk } = load(db);
  const blocked = await assessRisk({ phone: '01799999999', address: 'Banani, Dhaka', ip: '203.0.113.9' }, CFG);
  assert.equal(blocked.level, 'CRITICAL');
  assert.ok(blocked.flags.includes('blacklisted-ip'));
});

test('isBlockableIp: private, loopback and link-local are never auto-blacklisted', () => {
  const { isBlockableIp } = load(makeDb());
  for (const ip of ['0.0.0.0', '127.0.0.1', '::1', '10.0.0.1', '192.168.0.1', '169.254.1.1', '172.16.0.1', '172.31.255.1', '', null, undefined]) {
    assert.equal(isBlockableIp(ip), false, String(ip));
  }
  for (const ip of ['203.0.113.9', '8.8.8.8', '172.32.0.1', '1.1.1.1']) {
    assert.equal(isBlockableIp(ip), true, ip);
  }
});

test('velocity: many orders from one public ip auto-blacklist that ip', async () => {
  const ip = '203.0.113.9';
  const orders = Array.from({ length: 8 }, () => ({ phone: '0171111' + Math.floor(Math.random() * 9000 + 1000), ip, status: 'CONFIRMED', createdAt: minutesAgo(1) }));
  const db = makeDb({ orders });
  const { assessRisk } = load(db);
  const r = await assessRisk({ phone: '01799999999', address: 'Banani', ip }, CFG);
  assert.equal(r.level, 'CRITICAL');
  assert.ok(r.flags.some((f) => f.startsWith('velocity-ip')));
  assert.equal(db.created.length, 1);
  assert.equal(db.created[0].type, 'IP');
  assert.equal(db.created[0].value, ip);
  assert.equal(db.audits[0].action, 'AUTO_BLACKLIST_IP');
});

test('phone velocity is HIGH by default and only CRITICAL when the admin opted in', async () => {
  const phone = '01711111111';
  const orders = Array.from({ length: 9 }, () => ({ phone, ip: '203.0.113.' + Math.floor(Math.random() * 200 + 10), status: 'CONFIRMED', createdAt: minutesAgo(2) }));
  const db = makeDb({ orders });
  const lenient = await load(db).assessRisk({ phone, address: 'Banani', ip: '198.51.100.7' }, CFG);
  assert.equal(lenient.level, 'HIGH');
  assert.equal(db.created.length, 0);

  const strict = makeDb({ orders });
  const blocked = await load(strict).assessRisk({ phone, address: 'Banani', ip: '198.51.100.7' }, { ...CFG, autoBlacklistPhone: true });
  assert.equal(blocked.level, 'CRITICAL');
  assert.equal(strict.created[0].type, 'PHONE');
  assert.equal(strict.created[0].value, phone);
});

test('cancellations count as a soft signal; adding velocity makes it HIGH', async () => {
  const phone = '01722222222';
  const db = makeDb({ orders: [
    { phone, ip: '203.0.113.5', status: 'CANCELLED', createdAt: minutesAgo(60 * 24) },
    { phone, ip: '203.0.113.5', status: 'CANCELLED', createdAt: minutesAgo(60 * 24 * 2) },
    { phone, ip: '203.0.113.5', status: 'RETURNED', createdAt: minutesAgo(60 * 24 * 3) },
  ] });
  const { assessRisk } = load(db);
  const r = await assessRisk({ phone, address: 'Banani', ip: '198.51.100.7' }, CFG);
  assert.ok(r.flags.some((f) => f.includes('cancellations/returns')), JSON.stringify(r.flags));
  // one soft signal is not a level: the phone already exists, so nothing else fires
  assert.equal(r.level, 'LOW');

  // a second signal (3 orders in the last hour) is a *velocity* flag, which is HIGH by rule
  const busy = makeDb({ orders: [
    ...db.orders,
    { phone, ip: '203.0.113.5', status: 'CONFIRMED', createdAt: minutesAgo(5) },
    { phone, ip: '203.0.113.5', status: 'CONFIRMED', createdAt: minutesAgo(10) },
    { phone, ip: '203.0.113.5', status: 'CONFIRMED', createdAt: minutesAgo(15) },
  ] });
  const lifted = await load(busy).assessRisk({ phone, address: 'Banani', ip: '198.51.100.7' }, CFG);
  assert.equal(lifted.level, 'HIGH', JSON.stringify(lifted.flags));
  assert.ok(lifted.flags.some((f) => f.startsWith('velocity:')), JSON.stringify(lifted.flags));
});

test('junk config never crashes a checkout (NaN limits fall back, not throw)', async () => {
  const db = makeDb();
  const { assessRisk } = load(db);
  const r = await assessRisk({ phone: '01733333333', address: 'Banani', ip: '198.51.100.7' },
    { enabled: true, velocityMaxOrders: 'abc', velocityWindowMinutes: null, maxOrdersPerHourPerPhone: -5, highRiskCancelCount: 'x' });
  assert.ok(['LOW', 'MEDIUM'].includes(r.level), r.level);
});
