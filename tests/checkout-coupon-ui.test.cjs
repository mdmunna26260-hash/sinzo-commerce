const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const source = fs.readFileSync('app/checkout/page.tsx','utf8');
const css = fs.readFileSync('app/globals.css','utf8');

test('coupon entry is a compact, keyboard-operable disclosure closed by default', () => {
  assert.match(source, /\[couponOpen, setCouponOpen\] = useState\(false\)/);
  assert.match(source, /<button type="button" className="checkout-coupon-toggle" aria-expanded=\{couponOpen\} aria-controls="checkout-coupon-entry"/);
  assert.match(source, /id="checkout-coupon-entry" hidden=\{!couponOpen \|\| !!applied\}/);
  assert.match(css, /\.checkout-coupon-toggle:focus-visible/);
  assert.match(css, /\.checkout-coupon-toggle\s*\{[^}]*min-height:\s*44px/s);
});

test('applying, removing, and recovering a coupon retains its existing behavior', () => {
  assert.match(source, /setApplied\(j\); setCouponOpen\(false\)/);
  assert.match(source, /setApplied\(null\); setCoupon\(""\)/);
  assert.match(source, /setCouponOpen\(Boolean\(saved\.couponCode && !saved\.applied\)\)/);
  assert.match(source, /couponCode: applied\?\.code \|\| null/);
  assert.match(source, /Coupon <b>\{applied\.code\}<\/b> applied/);
  assert.match(source, /disabled=\{busy \|\| cbusy \|\| !coupon\.trim\(\)\}/);
});
