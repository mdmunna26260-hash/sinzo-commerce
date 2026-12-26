const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function browserHarness() {
  const ids = new Map(); const storage = new Map(); const pushes = [];
  const cfg = { integrations: { metaPixelId: '123456' } };
  ids.set('sz-cfg', { textContent: JSON.stringify(cfg) });
  const document = { readyState: 'loading', cookie: '', referrer: '',
    getElementById: id => ids.get(id), createElement: () => ({}),
    getElementsByTagName: () => [{ parentNode: { insertBefore: el => ids.set(el.id, el) } }],
    head: { appendChild: el => ids.set(el.id, el) } };
  const sandbox = { document, URL, URLSearchParams, Date, Math, console,
    setTimeout: () => 0, addEventListener: () => {}, location: { href: 'https://store.test/', search: '' },
    localStorage: { getItem: k => storage.get(k) || null, setItem: (k,v) => storage.set(k,v) },
    fetch: async () => ({ ok: true }), dataLayer: pushes };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const layout = fs.readFileSync('app/layout.tsx', 'utf8');
  const base = layout.match(/id="meta-pixel-base"[^\n]*__html: `([^`]+)`/)[1].replace('${pixelId}', '123456');
  vm.runInContext(base, sandbox);
  const mocks = {
    react: require('react'), 'react/jsx-runtime': require('react/jsx-runtime'),
    '@/lib/recovery-client': { safeTrackingUrl: x => x }, '@/components/img-src': {},
    '@/lib/cart-lines': {}, '@/lib/combo': {},
    // real match-key normaliser: the store narrows phone/email/name through it before
    // hand-or-hashing them to Meta
    '@/lib/meta-match': require('./load-ts.cjs').loader()('lib/meta-match.ts'),
  };
  const module = { exports: {} };
  const compiled = ts.transpileModule(fs.readFileSync('components/store.tsx', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  vm.runInContext('(function(require,module,exports){' + compiled + '\n})', sandbox)(id => mocks[id] || require(id), module, module.exports);
  return { app: module.exports, sandbox, pushes, calls: () => sandbox.fbq.queue };
}

test('base and client do not duplicate init; changed phone refreshes matching once', () => {
  const h = browserHarness();
  const inits = () => h.calls().filter(c => c[0] === 'init');
  assert.equal(inits().length, 1);
  h.app.ensurePixel(); h.app.ensurePixel(); assert.equal(inits().length, 1);
  h.app.setTrackingPhone('01712345678'); h.app.setTrackingPhone('01712345678'); h.app.ensurePixel();
  assert.equal(inits().length, 2);
  h.app.setTrackingPhone('01812345678'); assert.equal(inits().length, 3);
});
test('Purchase direct Meta ID, GTM identity and suppressed path preserve other event IDs', () => {
  const h = browserHarness();
  h.app.trackEvent('Purchase', { value: 100 }, { eventId: 'checkout-eid', metaEventId: 'ORD-1001' });
  assert.equal(h.calls().find(c => c[0] === 'track' && c[1] === 'Purchase')[3].eventID, 'ORD-1001');
  assert.equal(h.pushes[0].event_id, 'checkout-eid'); assert.equal(h.pushes[0].meta_event_id, 'ORD-1001');
  const count = h.calls().filter(c => c[0] === 'track' && c[1] === 'Purchase').length;
  h.app.trackEvent('Purchase', { value: 100 }, { eventId: 'different-eid', skipMeta: true });
  assert.equal(h.calls().filter(c => c[0] === 'track' && c[1] === 'Purchase').length, count);
  assert.equal(h.pushes[1].event_id, 'different-eid'); assert.equal(h.pushes[1].meta_event_id, null);
  assert.equal(h.pushes[1].meta_purchase_suppressed, true);
});

test('same order with a different retry eid is not re-fired in the same browser session', () => {
  const storage = new Map(); const events = [];
  const mocks = { react: { useEffect: f => f() },
    '@/components/store': { trackEvent: (...args) => events.push(args), setTrackingPhone: () => {} } };
  const module = { exports: {} };
  const source = ts.transpileModule(fs.readFileSync('app/order/success/tracker.tsx', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const sandbox = { URL, sessionStorage: { getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v) }, window: { location: { href: 'https://store.test/order/success?eid=foo' }, history: { replaceState() {} } } };
  vm.createContext(sandbox);
  vm.runInContext('(function(require,module,exports){' + source + '\n})', sandbox)(id => mocks[id] || require(id), module, module.exports);
  const props = { orderId: 'ORD-1001', metaEventId: 'ORD-1001', total: 100, items: [], num: 1 };
  module.exports.default({ ...props, eid: 'first' }); module.exports.default({ ...props, eid: 'retry' });
  assert.equal(events.length, 1); assert.equal(events[0][2].metaEventId, 'ORD-1001');
  module.exports.default({ ...props, orderId: 'ORD-1002', metaEventId: null, eid: 'third' });
  assert.equal(events.length, 2); assert.equal(events[1][2].skipMeta, true);
});

test('checkout uses synchronous in-flight guard before the network request', () => {
  const src = fs.readFileSync('app/checkout/page.tsx', 'utf8');
  const place = src.slice(src.indexOf('  const placeOrder = async () => {'), src.indexOf('\n  return (', src.indexOf('  const placeOrder = async () => {')));
  assert.match(place, /busy \|\| cbusy \|\| orderInFlight\.current/);
  assert.ok(place.indexOf('orderInFlight.current = true') < place.indexOf('await fetch('));
  assert.match(place, /orderInFlight.current = false; setBusy\(false\)/);
});

test('two immediate checkout submissions make one request and failure unlocks retry', async () => {
  const src = fs.readFileSync('app/checkout/page.tsx', 'utf8');
  const start = src.indexOf('  const placeOrder = async () => {');
  const end = src.indexOf('\n  };', start);
  const fn = src.slice(start, end + 5).replace('  const placeOrder = ', '').replace(/;$/, '');
  let calls = 0, reject;
  const sandbox = {
    busy: false, cbusy: false, orderInFlight: { current: false }, recoveryStage: 'idle', payment: 'COD',
    validate: () => true, captureRequest: { current: null }, setBusy: () => {}, trackEvent: () => {}, total: 100,
    purchaseEvent: { current: null }, newEventId: () => 'event-id', getCaptureKey: () => 'a'.repeat(64),
    form: { phone: '01712345678' }, normalizeBDPhone: x => x, trxId: '', senderNumber: '', applied: null,
    captureAttribution: () => ({}), lines: [], toast: () => {},
    fetch: () => { calls++; return new Promise((_, fail) => { reject = fail; }); },
  };
  const place = vm.runInNewContext('(' + fn + ')', sandbox);
  const first = place(); await place(); assert.equal(calls, 1);
  reject(new Error('offline')); await first; assert.equal(sandbox.orderInFlight.current, false);
  const retry = place(); assert.equal(calls, 2); reject(new Error('offline')); await retry;
});
