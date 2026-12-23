const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

function loadTsx(file, mocks) {
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  new Function('require', 'module', 'exports', code)(id => mocks[id] || require(id), module, module.exports);
  return module.exports.default;
}
function flatten(node) {
  const nodes = [];
  const walk = n => { if (Array.isArray(n)) return n.forEach(walk); if (!n?.props) return; nodes.push(n); walk(n.props.children); };
  walk(node); return nodes;
}
function accountHarness(session, customer) {
  const calls = [];
  const db = {
    customer: { findUnique: async q => { calls.push(['customer', q]); return customer; } },
    order: { findMany: async q => { calls.push(['orders', q]); return []; } },
  };
  const guest = () => {}, account = () => {};
  const component = loadTsx('app/account/page.tsx', {
    '@/lib/db': { db }, '@/lib/customer-auth': { getCustomerSessionFromRequest: async () => session },
    '@/lib/settings': { getSettings: async () => ({}), publicSettings: () => ({ store: {} }) },
    '@/lib/catalog': { getCategories: async () => [] }, '@/lib/category-tree': { navCats: x => x },
    '@/components/chrome': { Header: 'Header', Footer: 'Footer', Announcement: 'Announcement' },
    './guest': { __esModule: true, default: guest }, './client': { __esModule: true, default: account },
    '@/lib/session-token': { ALLOW_URL_TOKEN: false }, '@/lib/loyalty': { loyaltyCfg: () => ({ enabled: true }), pointsValue: n => n },
  });
  return { calls, guest, account, render: () => component({ searchParams: Promise.resolve({}) }) };
}

test('guest view never queries customers, orders, or rewards', async () => {
  const ui = accountHarness(null, null);
  const nodes = flatten(await ui.render());
  assert.ok(nodes.some(n => n.type === ui.guest));
  assert.ok(!nodes.some(n => n.type === ui.account));
  assert.deepEqual(ui.calls, []);
});

test('authenticated customers keep existing account and order history', async () => {
  const ui = accountHarness({ id: 5 }, { id: 5, phone: '01000000000', name: 'Demo', points: 0 });
  const nodes = flatten(await ui.render());
  assert.ok(nodes.some(n => n.type === ui.account));
  assert.ok(!nodes.some(n => n.type === ui.guest));
  assert.equal(ui.calls.find(([kind]) => kind === 'orders')[1].where.phone, '01000000000');
});

test('removed customer session falls back to guest without looking up orders', async () => {
  const ui = accountHarness({ id: 5 }, null);
  assert.ok(flatten(await ui.render()).some(n => n.type === ui.guest));
  assert.equal(ui.calls.some(([kind]) => kind === 'orders'), false);
});

test('guest options link to existing flows and recent items stay on the device', () => {
  const guest = fs.readFileSync('app/account/guest.tsx', 'utf8');
  assert.match(guest, /href="\/track"/);
  assert.match(guest, /href="\/cart"/);
  assert.match(guest, /href="\/login"/);
  assert.match(guest, /href="\/login\?mode=register"/);
  assert.match(guest, /localStorage\.getItem\("sz_recent"\)/);
  assert.match(guest, /Saved on this browser only/);
  assert.match(guest, /fetch\("\/api\/track\/status"/);
  assert.match(guest, /method: "POST"/);
  assert.match(guest, /count.*items.*in your cart/);
  assert.match(guest, /Your cart is empty/);
  assert.doesNotMatch(guest, /customer\.phone|order\.find/);
  assert.match(fs.readFileSync('app/login/page.tsx', 'utf8'), /sp\.get\("mode"\) === "register"\) setMode\("register"\)/);
});
