const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { loader } = require('./load-ts.cjs');
const { issueSpinCoupon, spinCode, prizeForDraw, SPIN_PRIZES, SPIN_CAP } = loader()('lib/spin-wheel.ts');
const { couponDiscount } = loader()('lib/checkout-pricing.ts');

test('random browser identifier gives stable non-guessable code and rejects malformed identifiers', () => {
  const id = 'a'.repeat(64);
  assert.match(spinCode(id), /^SPIN-[A-F0-9]{24}$/);
  assert.equal(spinCode(id), spinCode(id));
  assert.notEqual(spinCode(id), spinCode('b'.repeat(64)));
  for (const bad of ['', 'a'.repeat(63), 'z'.repeat(64), 'A'.repeat(64)]) assert.equal(spinCode(bad), null);
});

test('issuance creates a bounded single-use 24-hour coupon and retry returns same result', async () => {
  let saved, creates = 0;
  const coupons = { findUnique: async () => saved || null, create: async ({data}) => { creates++; return saved = data; } };
  const now = new Date('2026-12-15T18:00:00Z');
  const first = await issueSpinCoupon(coupons, 'a'.repeat(64), now);
  const second = await issueSpinCoupon(coupons, 'a'.repeat(64), new Date('2026-12-16T00:00:00Z'));
  assert.equal(creates, 1); assert.equal(second, first);
  assert.equal(first.type, 'percent'); assert.ok(SPIN_PRIZES.includes(first.value));
  assert.equal(first.maxDiscount, 300); assert.equal(first.usageLimit, first.value === 0 ? 0 : 1);
  assert.equal(first.active, first.value !== 0);
  assert.equal(first.endsAt.getTime() - first.startsAt.getTime(), 86400000);
  assert.equal(couponDiscount(2000, {type:'percent', value:30, maxDiscount: SPIN_CAP}), 300);
  assert.equal(couponDiscount(1000, {type:'percent', value:10, maxDiscount: SPIN_CAP}), 100);
});

test('simultaneous duplicate requests return the coupon that won the unique insert', async () => {
  let saved;
  const coupons = {
    findUnique: async () => saved || null,
    create: async ({data}) => { if (saved) { const e = new Error('unique'); e.code='P2002'; throw e; } saved = data; return data; },
  };
  const [a,b] = await Promise.all([issueSpinCoupon(coupons, 'b'.repeat(64)), issueSpinCoupon(coupons, 'b'.repeat(64))]);
  assert.equal(a.code, b.code); assert.equal(a.value, b.value);
});

test('wheel is server driven, uses existing checkout coupons and excludes sensitive routes', () => {
  const ui = fs.readFileSync('components/spin-wheel.tsx','utf8');
  const route = fs.readFileSync('app/api/spin/route.ts','utf8');
  const checkout = fs.readFileSync('app/api/checkout/route.ts','utf8');
  assert.match(ui, /fetch\("\/api\/spin"/);
  assert.match(ui, /admin\|api\|checkout\|order\|invoice/);
  assert.match(ui, /prefers-reduced-motion/);
  assert.match(ui, /role="dialog" aria-modal="true"/);
  assert.match(route, /issueSpinCoupon\(db\.coupon/);
  assert.match(route, /spin-burst/);
  assert.match(checkout, /validateCoupon\(tx, coupon, subtotal, cleanPhone\)/);
  assert.match(checkout, /usedCount: \{ increment: 1 \}/);
});


test('wheel opens after five seconds only for new undismissed browsers', () => {
  const ui = fs.readFileSync('components/spin-wheel.tsx', 'utf8');
  assert.match(ui, /allowed && !stored && !localStorage\.getItem\(DISMISS_KEY\).*setTimeout\(\(\) => setOpen\(true\), 5000\)/);
  assert.match(ui, /localStorage\.setItem\(DISMISS_KEY, "1"\)/);
  assert.match(ui, /className="spin-launcher"[^>]*onClick=\{\(\) => setOpen\(true\)\}/);
});


test('weighted draws use the exact requested probabilities', () => {
  const counts = new Map();
  for (let i = 0; i < 100; i++) { const value = prizeForDraw(i); counts.set(value, (counts.get(value) || 0) + 1); }
  assert.deepEqual(Object.fromEntries(counts), { 0: 1, 3: 1, 5: 1, 8: 2, 10: 30, 15: 65 });
  assert.throws(() => prizeForDraw(-1)); assert.throws(() => prizeForDraw(100));
});

test('no-discount result is durable, inactive, and returns no coupon', async () => {
  const noWin = { code: spinCode('d'.repeat(64)), value: 0, active: false, usageLimit: 0 };
  const coupons = { findUnique: async () => noWin, create: async () => { throw new Error('must not create another spin'); } };
  assert.equal(await issueSpinCoupon(coupons, 'd'.repeat(64)), noWin);
  const route = fs.readFileSync('app/api/spin/route.ts', 'utf8');
  const ui = fs.readFileSync('components/spin-wheel.tsx', 'utf8');
  assert.match(route, /code: noDiscount \? null : coupon.code/);
  assert.match(ui, /No discount this time/);
  assert.match(ui, /prize.percent !== 0/);
});

test('admin switch is off by default and guards new issuance server-side', () => {
  const settings = fs.readFileSync('lib/settings.ts','utf8');
  const ui = fs.readFileSync('app/admin/(panel)/settings/client.tsx','utf8');
  const layout = fs.readFileSync('app/layout.tsx','utf8');
  const route = fs.readFileSync('app/api/spin/route.ts','utf8');
  assert.match(settings, /spinWheel: \{ enabled: s\.spinWheel\?\.enabled === true \}/);
  assert.match(ui, /Enable spin wheel/);
  assert.match(ui, /saveBtn\("spinWheel"\)/);
  assert.match(layout, /<SpinWheel enabled=\{cfg\?\.spinWheel\?\.enabled === true\}/);
  assert.match(route, /await getSettings\(true\)/);
  assert.match(route, /!existing && settings\.spinWheel\?\.enabled !== true/);
});


test('the wheel does not display the probability breakdown', () => {
  const ui = fs.readFileSync('components/spin-wheel.tsx', 'utf8');
  assert.doesNotMatch(ui, /Chances:/);
  assert.match(ui, /value === 0 \? "No discount"/);
});
