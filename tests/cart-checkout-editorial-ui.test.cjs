const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const cart = fs.readFileSync('app/cart/page.tsx', 'utf8');
const checkout = fs.readFileSync('app/checkout/page.tsx', 'utf8');
const css = fs.readFileSync('app/globals.css', 'utf8');

test('checkout details retain persistent associated labels and validation', () => {
  for (const field of ['phone', 'email', 'name', 'address']) {
    assert.match(checkout, new RegExp(`className="checkout-label" htmlFor="checkout-${field}"`));
    assert.match(checkout, new RegExp(`id="checkout-${field}"`));
    assert.match(checkout, new RegExp(`checkout-${field}-error`));
  }
  assert.match(css, /\.checkout-minimal-form \.checkout-label \{ display: block/);
  assert.match(checkout, /checkout-area-picker.*radiogroup/);
  assert.match(checkout, /checkout-pm-pills/);
});

test('cart and checkout preserve live items, totals and existing actions', () => {
  assert.match(cart, /className="container cart-page"/);
  assert.match(cart, /aria-label="Coupon code"/);
  assert.match(cart, /onClick=\{applyCoupon\}/);
  assert.match(cart, /href="\/checkout"/);
  assert.match(checkout, /className="checkout-submit-bar"/);
  assert.match(checkout, /checkout-submit-total/);
  assert.match(css, /\.cart-page \.cart-size-select \{ min-height: 44px/);
  assert.match(css, /\.checkout-summary h2 \{ font-family: var\(--font-head\)/);
});
