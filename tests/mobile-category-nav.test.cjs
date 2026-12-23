const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const { loader } = require('./load-ts.cjs');
const tree = loader()('lib/category-tree.ts');
const source = fs.readFileSync('components/mobile-category-nav.tsx', 'utf8');
const chrome = fs.readFileSync('components/chrome.tsx', 'utf8');
const css = fs.readFileSync('app/globals.css', 'utf8');

function screen() {
  let state = [], cursor = 0, navigations = 0;
  const mocks = {
    react: { useState(value) { const i = cursor++; if (!(i in state)) state[i] = value; return [state[i], next => { state[i] = typeof next === 'function' ? next(state[i]) : next; }]; } },
    'next/link': { __esModule: true, default: 'Link' },
    '@/lib/category-tree': tree,
  };
  const module = { exports: {} };
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  new Function('require', 'module', 'exports', compiled)(id => mocks[id] || require(id), module, module.exports);
  const categories = tree.navCats([
    { id: 3, name: 'Slim', slug: 'slim', parentId: 2 },
    { id: 2, name: 'Denim', slug: 'denim', parentId: 1 },
    { id: 1, name: 'Pants', slug: 'pants', parentId: null },
    ...Array.from({length: 8}, (_, i) => ({id: 10+i, name:'Main '+i, slug:'main-'+i, parentId:null})),
  ]);
  const nodes = () => { cursor = 0; const result = []; const walk = n => { if (Array.isArray(n)) return n.forEach(walk); if (!n?.props) return; result.push(n); walk(n.props.children); }; walk(module.exports.default({categories,onNavigate:()=>navigations++})); return result; };
  const find = fn => { const node = nodes().find(fn); assert.ok(node); return node; };
  return {nodes,find,navigations:()=>navigations};
}

test('mobile menu expands main and sub categories independently and preserves links', () => {
  const ui = screen();
  assert.equal(ui.nodes().filter(n => n.type === 'Link').length, 9);
  assert.equal(ui.nodes().some(n => n.props.href === '/products?category=denim'), false);
  let parent = ui.find(n => n.props['aria-label'] === 'Show Pants subcategories');
  assert.equal(parent.props['aria-expanded'], false);
  parent.props.onClick();
  parent = ui.find(n => n.props['aria-label'] === 'Hide Pants subcategories');
  assert.equal(parent.props['aria-expanded'], true);
  assert.equal(parent.props['aria-controls'], 'mobile-category-1');
  assert.ok(ui.find(n => n.props.href === '/products?category=denim'));
  assert.equal(ui.nodes().some(n => n.props.href === '/products?category=slim'), false);
  ui.find(n => n.props['aria-label'] === 'Show Denim subcategories').props.onClick();
  ui.find(n => n.props.href === '/products?category=slim').props.onClick();
  assert.equal(ui.navigations(), 1);
  ui.find(n => n.props['aria-label'] === 'Hide Pants subcategories').props.onClick();
  assert.equal(ui.nodes().some(n => n.props.href === '/products?category=denim'), false);
});

test('drawer renders all category roots and accessible 44px toggles', () => {
  assert.match(chrome, /<MobileCategoryNav categories=\{categories\} onNavigate=\{\(\) => setOpen\(false\)\}/);
  assert.doesNotMatch(chrome, /categories\.slice\(0, 6\)/);
  assert.match(css, /\.mobile-category-toggle \{[^}]*width: 44px; min-height: 44px/);
  assert.match(css, /\.mobile-category-toggle:focus-visible/);
});
