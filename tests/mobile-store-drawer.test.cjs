const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const chrome = fs.readFileSync('components/chrome.tsx', 'utf8');
const css = fs.readFileSync('app/globals.css', 'utf8');

test('mobile menu is a left drawer outside the sticky header with an overlay', () => {
  const drawer = chrome.indexOf('<div className="mobile-menu-overlay"');
  assert.ok(drawer > chrome.indexOf('</header>'));
  assert.match(chrome, /className="mobile-menu-overlay" onClick=\{\(\) => setOpen\(false\)\}/);
  assert.match(chrome, /className="mobile-menu-drawer" role="dialog" aria-modal="true"/);
  assert.match(chrome, /className="mobile-menu-drawer"[^>]*onClick=\{\(e\) => e.stopPropagation\(\)\}/);
  assert.match(css, /@keyframes mobileDrawerIn\s*\{\s*from\s*\{\s*transform:\s*translateX\(-100%\)/);
  assert.match(css, /prefers-reduced-motion: reduce[^}]*mobile-menu-overlay, \.mobile-menu-drawer/s);
});

test('drawer provides focus, escape, scrolling, and route controls', () => {
  assert.match(chrome, /aria-expanded=\{open\} aria-controls="store-mobile-menu"/);
  assert.match(chrome, /aria-label="Close menu" onClick=\{\(\) => setOpen\(false\)\}/);
  assert.match(chrome, /closeMenuRef\.current\?\.focus\(\)/);
  assert.match(chrome, /burgerRef\.current\?\.focus\(\)/);
  assert.match(chrome, /e\.key === "Escape"/);
  assert.match(chrome, /e\.key !== "Tab"/);
  assert.match(chrome, /document\.body\.style\.overflow = "hidden"/);
  assert.match(chrome, /document\.body\.style\.overflow = previousOverflow/);
  assert.match(chrome, /window\.innerWidth > 900/);
  assert.match(chrome, /href="\/track" onClick=\{\(\) => setOpen\(false\)\}/);
  assert.match(chrome, /href="\/cart" onClick=\{\(\) => setOpen\(false\)\}/);
});
