const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const { loader } = require('./load-ts.cjs');
const time = loader()('lib/dhaka-time.ts');
const reports = loader()('lib/reports.ts');
const iso = d => d.toISOString();

test('Dhaka day boundary is 18:00 UTC across a calendar rollover', () => {
  const before = new Date('2026-11-24T17:59:59.999Z');
  const after = new Date('2026-11-24T18:00:00.000Z');
  assert.equal(time.dhakaDateKey(before), '2026-11-24');
  assert.equal(time.dhakaDateKey(after), '2026-11-25');
  assert.equal(iso(time.dhakaDayStart(before)), '2026-11-23T18:00:00.000Z');
  assert.equal(iso(time.dhakaDayStart(after)), '2026-11-24T18:00:00.000Z');
  assert.equal(iso(time.dhakaDayStart(after, -1)), '2026-11-23T18:00:00.000Z');
});
test('today, yesterday, month and custom reports use complete Dhaka days', () => {
  const now = new Date('2026-12-31T18:15:00Z'); // Jan 1 in Dhaka
  const check = (sp, start, end) => { const r = reports.resolveRange(sp, now); assert.equal(iso(r.start), start); assert.equal(iso(r.end), end); };
  check({ preset: 'today' }, '2026-12-31T18:00:00.000Z', '2027-01-01T17:59:59.999Z');
  check({ preset: 'yesterday' }, '2026-12-30T18:00:00.000Z', '2026-12-31T17:59:59.999Z');
  check({ preset: 'month' }, '2026-12-31T18:00:00.000Z', '2027-01-01T17:59:59.999Z');
  check({ preset: 'custom', from: '2026-11-24', to: '2026-11-25' }, '2026-11-23T18:00:00.000Z', '2026-11-25T17:59:59.999Z');
  assert.equal(reports.monthKey(new Date('2026-12-31T18:00:00Z')), '2027-01');
  assert.equal(time.dhakaMidnight('2026-02-30'), null);
  assert.equal(reports.resolveRange({ preset: 'custom', from: '2026-12-05', to: '2026-12-01' }, now).label, 'Last 30 days');
});
test('server timezone does not alter Dhaka report boundaries', () => {
  const script = `const l=require('./tests/load-ts.cjs').loader();const r=l('lib/reports.ts').resolveRange({preset:'yesterday'},new Date('2026-12-31T18:15:00Z')); console.log(r.start.toISOString()+' '+r.end.toISOString())`;
  const results = ['UTC', 'America/New_York', 'Asia/Tokyo', 'Asia/Dhaka'].map(TZ => execFileSync(process.execPath, ['-e', script], { env: { ...process.env, TZ }, encoding: 'utf8' }).trim());
  assert.equal(new Set(results).size, 1);
});
test('dashboard, analytics and order date filters use explicit store timezone', () => {
  const dashboard = fs.readFileSync('app/admin/(panel)/dashboard/page.tsx', 'utf8');
  const analytics = fs.readFileSync('app/admin/(panel)/analytics/page.tsx', 'utf8');
  // The order date filter moved from the browser (dhakaDateKey on a rendered row) into the
  // query (lib/order-filters.ts), so the assertion follows it: the day boundaries must still be
  // Dhaka's, computed by dhaka-day helpers rather than Date arithmetic on the server's clock.
  const filters = fs.readFileSync('lib/order-filters.ts', 'utf8');
  const ordersPage = fs.readFileSync('app/admin/(panel)/orders/page.tsx', 'utf8');
  assert.match(dashboard, /dhakaDayStart\(now\)/); assert.match(dashboard, /lt: startTomorrow/);
  assert.match(analytics, /import \{ resolveRange \} from "@\/lib\/reports"/);
  assert.match(ordersPage, /orderFilterWhere/);
  assert.match(filters, /dhakaDayStart\(now/);
  assert.match(filters, /dhakaMidnight\(/);
  assert.doesNotMatch(filters, /86_400_000|86400000|setHours/); // no hand-rolled day maths
});
