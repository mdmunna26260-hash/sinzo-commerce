const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const { loader } = require('./load-ts.cjs');

const initial = [
  { id: 11, title: 'Shadow denim', sku: 'D1', tags: '', categoryName: 'Denim', featured: false, image: '/a.jpg', price: 1200, stock: 5, lowStock: 2, status: 'ACTIVE', variants: [], views: 1 },
  { id: 22, title: 'Leather jacket', sku: 'J1', tags: '', categoryName: 'Jacket', featured: true, image: '/b.jpg', price: 2400, stock: 1, lowStock: 2, status: 'DRAFT', variants: [], views: 2 },
  { id: 33, title: 'Blue shirt', sku: 'S1', tags: '', categoryName: 'Shirt', image: null, price: 900, stock: 3, lowStock: 2, status: 'ACTIVE', variants: [], views: 3 },
];
function screen({ request } = {}) {
  let cursor = 0, target = null, frame = 0; const state = [], calls = [];
  const list = { contains: node => !!node?.inList };
  const document = { elementFromPoint: () => target === null ? null : { closest: () => ({ inList: true, dataset: { productReorderId: String(target) } }) } };
  const mocks = {
    react: { useState(value) { const i = cursor++; if (!(i in state)) state[i] = typeof value === 'function' ? value() : value; return [state[i], v => { state[i] = typeof v === 'function' ? v(state[i]) : v; }]; }, useRef(value) { const i = cursor++; if (!(i in state)) state[i] = { current: value }; return state[i]; }, useEffect() {}, useMemo: fn => fn() },
    'next/navigation': { useRouter: () => ({ refresh() {} }) },
    '@/lib/afetch': { withToken: x => x, afetch: async (url, opts) => { calls.push([url, opts]); return request ? request(url, opts) : { ok: true, json: async () => ({}) }; } },
  };
  const source = fs.readFileSync('app/admin/(panel)/products/client.tsx', 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', 'document', 'window', 'requestAnimationFrame', 'cancelAnimationFrame', compiled)(id => mocks[id] || (id.startsWith('@/') ? loader()(id.replace('@/', '') + '.ts') : require(id)), module, module.exports, document, { innerHeight: 800, scrollBy() {} }, () => ++frame, () => {});
  const nodes = () => { cursor = 0; const result = []; const walk = n => { if (Array.isArray(n)) return n.forEach(walk); if (!n?.props) return; result.push(n); walk(n.props.children); }; walk(module.exports.default({ initial, categories: [] })); const ul = result.find(n => n.props.className === 'product-mobile-list'); if (ul?.ref) ul.ref.current = list; return result; };
  const find = predicate => { const n = nodes().find(predicate); assert.ok(n, 'Expected element'); return n; };
  return { nodes, calls, find, target(id) { target = id; } };
}
const labelled = text => n => n.type === 'button' && n.props['aria-label'] === text;
const flush = () => new Promise(resolve => setImmediate(resolve));

test('mobile cards keep product data, actions and desktop table', () => {
  const ui = screen(); const nodes = ui.nodes();
  assert.ok(nodes.some(n => n.props.className === 'product-list-desktop acard'));
  assert.equal(nodes.filter(n => n.props['data-product-reorder-id']).length, 3);
  assert.ok(nodes.some(n => n.props.className === 'product-mobile-title' && n.props.children === 'Leather jacket'));
  assert.ok(nodes.some(n => n.props.className === 'product-mobile-details' && JSON.stringify(n.props.children).includes('D1')));
  ui.find(labelled('Move Shadow denim up')); ui.find(labelled('Move Shadow denim down'));
  ui.find(labelled('Duplicate Shadow denim')); ui.find(labelled('Delete Shadow denim'));
  assert.equal(ui.find(labelled('Move Shadow denim up')).props.disabled, true);
  assert.equal(ui.find(labelled('Move Blue shirt down')).props.disabled, true);
});

test('mobile arrow saves the complete order and handles failure by restoring the list', async () => {
  const ui = screen({ request: async () => ({ ok: false, json: async () => ({ error: 'Save failed' }) }) });
  ui.find(labelled('Move Shadow denim down')).props.onClick();
  await flush();
  assert.deepEqual(JSON.parse(ui.calls[0][1].body).ids, [22, 11, 33]);
  assert.deepEqual(ui.nodes().filter(n => n.props['data-product-reorder-id']).map(n => n.props['data-product-reorder-id']), [11, 22, 33]);
  assert.equal(ui.find(n => n.props.role === 'status').props.children, 'Save failed');
});

test('touch handle drops using pointer position and cancellation never saves', async () => {
  const ui = screen(); const grip = ui.find(labelled('Drag to reorder Shadow denim'));
  const event = (y) => ({ pointerId: 4, button: 0, clientX: 50, clientY: y, currentTarget: { setPointerCapture() {} } });
  grip.props.onPointerDown(event(100)); grip.props.onPointerMove(event(150)); ui.target(33); grip.props.onPointerUp(event(150));
  await flush();
  assert.deepEqual(JSON.parse(ui.calls[0][1].body).ids, [22, 33, 11]);
  const second = ui.find(labelled('Drag to reorder Leather jacket'));
  second.props.onPointerDown(event(100)); second.props.onPointerMove(event(150)); second.props.onPointerCancel(event(150));
  assert.equal(ui.calls.length, 1);
});

test('search disables drag and movement uses full-list position', async () => {
  const ui = screen(); ui.find(n => n.type === 'input' && n.props.placeholder === 'Search products…').props.onChange({ target: { value: 'jacket' } });
  assert.equal(ui.find(labelled('Drag to reorder Leather jacket')).props.disabled, true);
  assert.equal(ui.find(labelled('Move Leather jacket up')).props.disabled, false);
  ui.find(labelled('Move Leather jacket up')).props.onClick(); await flush();
  assert.deepEqual(JSON.parse(ui.calls[0][1].body).ids, [22, 11, 33]);
});

test('mobile layout is scoped and controls keep 44px touch targets', () => {
  const css = fs.readFileSync('app/admin/admin.css', 'utf8');
  assert.match(css, /@media \(max-width: 760px\)\s*\{\s*\.product-list-desktop/);
  assert.match(css, /\.product-mobile-actions button\s*\{[^}]*min-width:\s*44px;\s*min-height:\s*44px/s);
  assert.match(css, /\.product-mobile-grip\s*\{[^}]*touch-action:\s*none/s);
});
