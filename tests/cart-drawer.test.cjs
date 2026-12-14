const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { loader } = require('./load-ts.cjs');
const file = fs.readFileSync('components/cart-drawer.tsx', 'utf8');
const header = fs.readFileSync('components/chrome.tsx', 'utf8');
const bottom = fs.readFileSync('components/bottom-nav.tsx', 'utf8');
const layout = fs.readFileSync('app/layout.tsx', 'utf8');
const css = fs.readFileSync('app/globals.css', 'utf8');

test('cart icon keeps link fallback, with modified clicks retaining browser behavior', () => {
  const load = loader({ 'next/link': {}, 'next/navigation': {}, './img-src': {}, './store': {} });
  const { openCartOnClick } = load('components/cart-drawer-link.ts');
  let opens = 0, prevented = 0;
  const event = (extra={}) => ({ button:0, defaultPrevented:false, preventDefault(){ prevented++ }, ...extra });
  openCartOnClick(event(), () => opens++);
  assert.equal(opens, 1); assert.equal(prevented, 1);
  for (const extra of [{metaKey:true},{ctrlKey:true},{shiftKey:true},{altKey:true},{button:1},{defaultPrevented:true}]) openCartOnClick(event(extra), () => opens++);
  openCartOnClick(event(), null);
  assert.equal(opens, 1); assert.equal(prevented, 1);
});

test('global cart provider and cart icons retain full cart links', () => {
  assert.match(layout, /<CartProvider>\s*<CartDrawerProvider>/);
  assert.match(header, /href="\/cart" className="icon-btn"[^\n]*openCartOnClick\(e, openCart\)/);
  assert.match(bottom, /item\.href === "\/cart" \? \(e\) => openCartOnClick\(e, openCart\)/);
  assert.match(file, /href="\/cart" className="cart-drawer-view" onClick=\{close\}/);
  assert.match(file, /href="\/checkout" className="btn" onClick=\{close\}/);
});

test('drawer handles empty cart, prices, cart changes, focus, and close controls', () => {
  for (const text of ['Your cart is empty.', 'Items subtotal', 'eligible discounts are calculated at checkout.']) assert.ok(file.includes(text));
  assert.match(file, /!ready \? <p role="status">/);
  assert.match(file, /line\.qty <= 1 \? remove\(line\.key\) : setQty\(line\.key, line\.qty - 1\)/);
  assert.match(file, /setQty\(line\.key, line\.qty \+ 1\)/);
  assert.match(file, /role="dialog" aria-modal="true"/);
  assert.match(file, /className="cart-drawer-overlay" onClick=\{close\}/);
  assert.match(file, /e\.key === "Escape"/);
  assert.match(file, /e\.key !== "Tab"/);
  assert.match(file, /document\.body\.style\.overflow = previousOverflow/);
  assert.match(file, /openerRef\.current\.focus\(\)/);
  assert.match(css, /@keyframes cartDrawerIn\s*\{\s*from\s*\{\s*transform:\s*translateX\(100%\)/);
  assert.match(css, /prefers-reduced-motion: reduce[^}]*cart-drawer-overlay, \.cart-drawer/s);
});
