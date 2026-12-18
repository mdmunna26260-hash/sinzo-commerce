const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const login = fs.readFileSync('app/login/page.tsx','utf8');
const track = fs.readFileSync('app/track/client.tsx','utf8');
const chrome = fs.readFileSync('components/chrome.tsx','utf8');
const returns = fs.readFileSync('app/returns/page.tsx','utf8');
const css = fs.readFileSync('app/globals.css','utf8');

test('login and tracking retain accessible labels and working forms', () => {
  assert.match(login, /htmlFor="register-name"/);
  assert.match(login, /id="register-name"/);
  assert.match(login, /htmlFor="register-email"/);
  assert.match(login, /aria-pressed=\{mode === "login"\}/);
  assert.match(login, /<form onSubmit=\{submit\}/);
  assert.match(track, /className="trk-label" htmlFor="trk-q"/);
  assert.match(track, /lookup\(code\)/);
  assert.match(css, /\.customer-login :is\(input, button, a\):focus-visible/);
});

test('footer avoids dead shipping anchor and unsupported automatic discount claim', () => {
  assert.doesNotMatch(chrome, /\/returns#delivery/);
  assert.doesNotMatch(chrome, /10% off your first order/);
  assert.match(chrome, /href="\/returns">Returns &amp; Exchange/);
  assert.match(chrome, /fetch\("\/api\/newsletter"/);
  assert.match(returns, /id="returns"/);
  assert.match(returns, /within 2 days of delivery/);
});
