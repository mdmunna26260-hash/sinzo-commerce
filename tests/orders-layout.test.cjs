const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

// Exercise the actual component's filters and selection with a minimal hook host.
// CSS breakpoints still require a browser visual check; these are behavior tests.
function screen(initialTab = 'ALL', options = {}) {
  const state = []; let cursor = 0;
  const pushed = [];
  const module = { exports: {} };
  const mocks = {
    react: {
      useState(init) { const i = cursor++; if (!(i in state)) state[i] = typeof init === 'function' ? init() : init; return [state[i], v => { state[i] = typeof v === 'function' ? v(state[i]) : v; }]; },
      useMemo: fn => fn(),
      useRef(value) { const i = cursor++; if (!(i in state)) state[i] = { current: value }; return state[i]; },
      useEffect: () => {},
      // startTransition(fn) must run fn synchronously so a click is observable in `pushed`
      useTransition: () => [false, (fn) => { fn(); }],
    },
    'next/link': { __esModule: true, default: 'Link' },
    'next/navigation': { useRouter: () => ({ push: url => pushed.push(url), refresh() {} }) },
    '@/lib/admin-workflow': require('./load-ts.cjs').loader()('lib/admin-workflow.ts'),
    '@/lib/dhaka-time': require('./load-ts.cjs').loader()('lib/dhaka-time.ts'),
    '@/lib/order-filters': require('./load-ts.cjs').loader()('lib/order-filters.ts'),
    '@/lib/escape-html': require('./load-ts.cjs').loader()('lib/escape-html.ts'),
    '@/lib/order-whatsapp': require('./load-ts.cjs').loader()('lib/order-whatsapp.ts'),
    '@/components/dates': { FmtDate: 'FmtDate' },
    '@/lib/courier-account': require('./load-ts.cjs').loader()('lib/courier-account.ts'),
    '@/components/admin/courier-account-picker': { useCourierAccountPicker: () => ({ chooseAccount: async () => options.account === null ? null : options.account || 'primary', picker: null }) },
    '@/lib/afetch': { withToken: url => url + (url.includes('?') ? '&' : '?') + 't=preview', copyText: async () => true, afetch: options.request || (async () => { throw new Error('Unexpected API call'); }) },
    '@/lib/phone': { telLink: phone => 'tel:' + phone, waLink: phone => 'https://wa.me/' + phone },
  };
  const compiled = ts.transpileModule(fs.readFileSync('app/admin/(panel)/orders/client.tsx', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  new Function('require', 'module', 'exports', 'confirm', 'alert', compiled)(id => mocks[id] || require(id), module, module.exports, message => { options.confirm?.(message); return options.confirmResult !== false; }, message => options.alert?.(message));
  const base = { phone: '01712345678', address: 'Dhaka', area: 'INSIDE_DHAKA', total: 1200, paymentMethod: 'COD', riskLevel: 'LOW', createdAt: new Date().toISOString() };
  const initial = [
    { ...base, id: 1, code: 'ORD-1', name: 'Customer One', status: options.initialStatus || 'PENDING', paymentStatus: 'PENDING', items: [{ title: 'Very long product title', variant: 'Black / XL', image: '/api/media/test-image', qty: 2 }] },
    { ...base, id: 2, area: 'OUTSIDE_DHAKA', code: 'ORD-2', name: 'Customer Two', status: options.secondStatus || 'DELIVERED', paymentStatus: 'PAID', courierConsignmentId: 'TRACK-222', items: [{ title: 'Preorder item', qty: 1, preorder: true }] },
  ];
  const nodes = () => {
    cursor = 0;
    const root = module.exports.default({
      initial, initialTab, initialQueue: options.initialQueue || "",
      page: options.page || 1,
      pages: options.pages || 1,
      total: options.total ?? initial.length,
      pageSize: options.pageSize || 50,
      counts: options.counts || { ALL: initial.length, PENDING: 0, CONFIRMED: 0, READY: 0, ACTIVE: 0, ON_HOLD: 0, PREORDER: 0, DELIVERED: 0, CLOSED: 0 },
      // filters/products/sizes are resolved by the server now (lib/order-filters.ts)
      filters: options.filters || { q: "", product: null, size: "", payment: "", zone: "", range: "", from: "", to: "" },
      products: options.products || [],
      sizes: options.sizes || ["S", "M", "L", "XL"],
    });
    const out = [];
    function walk(node) {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node || typeof node !== 'object' || !node.props) return;
      out.push(node); walk(node.props.children);
    }
    walk(root); return out;
  };
  return {
    nodes, pushed,
    find: predicate => { const node = nodes().find(predicate); assert.ok(node, 'Expected matching element'); return node; },
    cards: () => nodes().filter(n => n.type === 'article').map(n => n.props['aria-label']),
  };
}

test('orders render readable mobile cards alongside the desktop table and collapsed extra filters', () => {
  const ui = screen();
  assert.deepEqual(ui.cards(), ['Order ORD-1', 'Order ORD-2']);
  assert.equal(ui.find(n => n.props.id === 'orders-extra-filters').props.hidden, true);
  ui.find(n => n.type === 'table');
  ui.find(n => n.type === 'small' && n.props.children === 'Black / XL');
  ui.find(n => n.props['aria-label'] === 'WhatsApp Customer One');
  ui.find(n => n.props['aria-label'] === 'Call customer for ORD-1');
  assert.equal(ui.find(n => n.props['aria-label'] === 'View ORD-1 for Customer One').props.href, '/admin/orders/1?t=preview');
});
test('the search box mirrors ?q= and never filters the rows in the browser', () => {
  // ?q= is applied by the server (lib/order-filters.ts orderFilterWhere), so the value in the
  // box comes from the URL and typing only updates the draft box — the rows that arrive are
  // already the matches, and nothing on screen is hidden a second time.
  const ui = screen('ALL', { filters: { q: 'track-222', product: null, size: '', payment: '', zone: '', range: '', from: '', to: '' } });
  const input = () => ui.find(n => n.props.type === 'search');
  assert.equal(input().props.value, 'track-222');
  input().props.onChange({ target: { value: 'customer one' } });
  assert.equal(input().props.value, 'customer one');
  assert.deepEqual(ui.cards(), ['Order ORD-1', 'Order ORD-2']);
  // the clear button empties the box (the debounce then navigates with q="")
  assert.equal(ui.find(n => n.props['aria-label'] === 'Clear order search') !== undefined, true);
});
test('status tabs navigate to the server-filtered page instead of filtering in the browser', () => {
  const ui = screen('ALL', { counts: { ALL: 2, PENDING: 7 } });
  const tabs = () => ui.nodes().filter(n => n.type === 'button' && n.props.className?.startsWith('orders-status-tab'));
  assert.equal(tabs()[0].props['aria-pressed'], true);
  // the badge is the server's count for the whole tab, not a count of the rows on this page
  assert.ok(ui.nodes().some(n => n.type === 'span' && Array.isArray(n.props.children) && n.props.children[1] === 7));
  tabs()[1].props.onClick();
  assert.deepEqual(ui.pushed, ['/admin/orders?tab=PENDING&t=preview']);
  tabs()[0].props.onClick();
  assert.equal(ui.pushed.length, 1, 'clicking the active tab must not navigate');
  // a deep link renders exactly the page the server filtered for that tab
  const tabButtons = (ui) => ui.nodes().filter(n => n.type === 'button' && n.props.className?.startsWith('orders-status-tab'));
  assert.equal(tabButtons(screen('PREORDER'))[6].props['aria-pressed'], true);
  // an unknown tab falls back to ALL instead of rendering nothing
  assert.equal(tabButtons(screen('INVALID'))[0].props['aria-pressed'], true);
});

test('the pager walks the whole order table and preserves the active tab', () => {
  const ui = screen('ALL', { page: 2, pages: 5, total: 237 });
  const buttons = ui.nodes().filter(n => n.type === 'button' && typeof n.props.children === 'string' && /Previous|Next/.test(n.props.children));
  assert.equal(buttons.length, 2);
  assert.equal(buttons[0].props.disabled, false);
  assert.equal(buttons[1].props.disabled, false);
  buttons[0].props.onClick();
  buttons[1].props.onClick();
  assert.deepEqual(ui.pushed, ['/admin/orders?tab=ALL&t=preview', '/admin/orders?tab=ALL&page=3&t=preview']);
  // a single page never renders a pager
  assert.equal(screen('ALL').nodes().some(n => n.type === 'nav'), false);
  assert.equal(screen('ALL', { page: 1, pages: 3 }).nodes().filter(n => n.type === 'button' && n.props.children === '← Previous')[0].props.disabled, true);
  assert.equal(screen('ALL', { page: 3, pages: 3 }).nodes().filter(n => n.type === 'button' && n.props.children === 'Next →')[0].props.disabled, true);
});
test('product, size, payment, zone and date edit a draft and apply as ONE navigation', () => {
  const ui = screen('ALL', { products: [{ id: 7, title: 'Vintage Light Blue boxy fit' }], sizes: ['S', 'M', 'XL'] });
  ui.find(n => n.props['aria-controls'] === 'orders-extra-filters').props.onClick();
  assert.equal(ui.find(n => n.props.id === 'orders-extra-filters').props.hidden, false);
  const field = (label) => ui.find(n => n.props['aria-label'] === label);
  field('Filter by product').props.onChange({ target: { value: '7' } });
  field('Filter by size').props.onChange({ target: { value: 'XL' } });
  field('Filter by payment status').props.onChange({ target: { value: 'PAID' } });
  field('Filter by delivery zone').props.onChange({ target: { value: 'OUTSIDE_DHAKA' } });
  field('Filter by date range').props.onChange({ target: { value: 'week' } });
  // nothing has hit the database yet — the rows on screen are still the server's last answer
  assert.deepEqual(ui.pushed, []);
  assert.deepEqual(ui.cards(), ['Order ORD-1', 'Order ORD-2']);
  ui.find(n => n.type === 'button' && n.props.children === 'Apply filters').props.onClick();
  assert.deepEqual(ui.pushed, ['/admin/orders?tab=ALL&product=7&size=XL&payment=PAID&zone=OUTSIDE_DHAKA&range=week&t=preview']);
  // "Clear all" drops the search and every filter in one go
  ui.find(n => n.type === 'button' && n.props.children === 'Clear all').props.onClick();
  assert.deepEqual(ui.pushed[1], '/admin/orders?tab=ALL&t=preview');
  // a custom range reveals the two date inputs instead of hiding the choice behind a preset
  field('Filter by date range').props.onChange({ target: { value: 'custom' } });
  field('Orders from date'); field('Orders to date');
});
test('card selection exposes bulk actions and select-all shares state with the table', () => {
  const ui = screen();
  assert.equal(ui.nodes().some(n => n.type === 'fieldset'), false);
  ui.find(n => n.props['aria-label'] === 'Select ORD-1').props.onChange();
  ui.find(n => n.type === 'fieldset');
  assert.equal(ui.find(n => n.props['aria-label'] === 'Select ORD-1').props.checked, true);
  assert.deepEqual(ui.pushed, []);
  ui.find(n => n.props['aria-label'] === 'Select all matching orders').props.onChange();
  assert.equal(ui.find(n => n.props['aria-label'] === 'Select all matching orders in table').props.checked, true);
  ui.find(n => n.type === 'button' && n.props.children === 'Clear selection').props.onClick();
  assert.equal(ui.nodes().some(n => n.type === 'fieldset'), false);
});

test('cards render image thumbnails with a broken-image placeholder fallback and WP/Call links', () => {
  const ui = screen();
  const image = ui.find(n => n.type === 'img');
  assert.equal(image.props.src, '/api/media/test-image/w80');
  const target = { hidden: false }; image.props.onError({ currentTarget: target });
  assert.equal(target.hidden, true);
  const wp = ui.find(n => n.props['aria-label'] === 'WhatsApp Customer One');
  assert.ok(wp.props.href.startsWith('https://wa.me/'));
  assert.ok(wp.props.href.includes('ORD-1'));
  assert.equal(wp.props.href.includes('?t='), false);
  assert.equal(ui.find(n => n.props['aria-label'] === 'Call customer for ORD-1').props.href, 'tel:01712345678');
  assert.equal(ui.nodes().some(n => n.props['aria-label'] === 'Copy phone for ORD-1'), false);
});
test('sent orders show their consignment next to the order code and cannot be sent again', () => {
  const ui = screen('ALL', { initialStatus: 'CONFIRMED' });
  const cid = ui.find(n => n.props.className === 'order-mobile-consignment');
  assert.ok(cid.props.children.includes('TRACK-222'));
  const sends = ui.nodes().filter(n => n.props.className === 'abtn order-send');
  assert.equal(sends[0].props.disabled, false);
  assert.equal(sends[1].props.disabled, true);
});
test('courier send uses the existing endpoint only after confirmation and immediately shows the returned id', async () => {
  const calls = [];
  const ui = screen('ALL', { initialStatus: 'CONFIRMED', request: async (url, opts) => {
    calls.push([url, opts.method]);
    return { ok: true, json: async () => ({ ok: true, consignment: { consignment_id: 789123, delivery_status: 'in_review' } }) };
  } });
  await ui.find(n => n.props.className === 'abtn order-send').props.onClick();
  assert.deepEqual(calls, [['/api/admin/orders/1/courier', 'POST']]);
  assert.ok(ui.nodes().filter(n => n.props.className === 'order-mobile-consignment').some(n => n.props.children.includes('789123')));
  ui.find(n => n.props.className === 'abtn order-parcel');
});
test('mini status control uses the inventory-aware order update endpoint and shows the saved status', async () => {
  const calls = [];
  const ui = screen('PENDING', { request: async (url, opts) => {
    calls.push([url, opts.method, JSON.parse(opts.body)]);
    return { ok: true, json: async () => ({ ok: true, order: { status: 'CONFIRMED', paymentStatus: 'PENDING' } }) };
  } });
  await ui.find(n => n.props['aria-label'] === 'Change status for ORD-1').props.onChange({ target: { value: 'CONFIRMED' } });
  assert.deepEqual(calls, [['/api/admin/orders/1', 'PUT', { status: 'CONFIRMED' }]]);
  // the tab is now filtered on the server, so nothing is re-filtered here: the row the admin
  // just changed stays on screen and shows the status that was actually saved
  assert.deepEqual(ui.cards(), ['Order ORD-1', 'Order ORD-2']);
  assert.ok(ui.nodes().some(n => n.props.className === 'pill CONFIRMED'));
});
test('cancelled confirmations never call the courier or status APIs', async () => {
  const ui = screen('ALL', { initialStatus: 'CONFIRMED', confirmResult: false });
  await ui.find(n => n.props.className === 'abtn order-send').props.onClick();
  await ui.find(n => n.props['aria-label'] === 'Change status for ORD-1').props.onChange({ target: { value: 'CANCELLED' } });
  assert.equal(ui.find(n => n.props['aria-label'] === 'Change status for ORD-1').props.value, 'CONFIRMED');
});
test('failed fulfillment actions show an error and do not falsely change status or mark courier sent', async () => {
  const ui = screen('ALL', { initialStatus: 'CONFIRMED', request: async () => ({ ok: false, json: async () => ({ error: 'Inventory conflict' }) }) });
  await ui.find(n => n.props.className === 'abtn order-send').props.onClick();
  assert.equal(ui.find(n => n.props.className === 'abtn order-send').props.disabled, false);
  await ui.find(n => n.props['aria-label'] === 'Change status for ORD-1').props.onChange({ target: { value: 'DELIVERED' } });
  assert.equal(ui.find(n => n.props['aria-label'] === 'Change status for ORD-1').props.value, 'CONFIRMED');
  ui.find(n => n.props.role === 'alert');
});


test('WP draft includes products and follows the latest saved order status', async () => {
  const ui = screen('ALL', { request: async () => ({ ok: true, json: async () => ({ ok: true, order: { status: 'CONFIRMED', paymentStatus: 'PENDING' } }) }) });
  const draft = () => new URL(ui.find(n => n.props['aria-label'] === 'WhatsApp Customer One').props.href).searchParams.get('text');
  assert.ok(draft().includes('Very long product title (Black / XL) x2'));
  assert.equal(draft().includes('confirmed kora hoyeche'), false);
  await ui.find(n => n.props['aria-label'] === 'Change status for ORD-1').props.onChange({ target: { value: 'CONFIRMED' } });
  assert.ok(draft().includes('confirmed kora hoyeche'));
  assert.ok(draft().includes('Order ID: ORD-1'));
});

test('bulk courier network failures release the shared mutation lock for retry', async () => {
  let attempts = 0; const alerts = [];
  const ui = screen('ALL', { request: async () => { attempts++; throw new Error('Offline'); }, alert: message => alerts.push(message) });
  ui.find(n => n.props['aria-label'] === 'Select ORD-1').props.onChange();
  await ui.find(n => n.type === 'button' && n.props.children === 'Send to Steadfast').props.onClick();
  assert.equal(ui.find(n => n.type === 'fieldset').props.disabled, false);
  await ui.find(n => n.type === 'button' && n.props.children === 'Send to Steadfast').props.onClick();
  assert.equal(attempts, 2);
  assert.equal(alerts.length, 2);
});
test('an in-flight bulk courier request blocks a second booking action', async () => {
  let finish; let calls = 0;
  const ui = screen('ALL', { request: async () => { calls++; return new Promise(resolve => { finish = resolve; }); } });
  ui.find(n => n.props['aria-label'] === 'Select ORD-1').props.onChange();
  const pending = ui.find(n => n.type === 'button' && n.props.children === 'Send to Steadfast').props.onClick();
  await ui.find(n => n.props.className === 'abtn order-confirm').props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  finish({ ok: true, json: async () => ({ sent: 1, failed: 0 }) });
  await pending;
});

test('pending primary action confirms through the real status endpoint, then exposes courier booking', async () => {
  const calls = [];
  const ui = screen('ALL', { request: async (url, opts) => {
    calls.push([url, opts.method, JSON.parse(opts.body)]);
    return { ok: true, json: async () => ({ ok: true, order: { status: 'CONFIRMED' } }) };
  } });
  await ui.find(n => n.props.className === 'abtn order-confirm').props.onClick();
  assert.deepEqual(calls, [['/api/admin/orders/1', 'PUT', { status: 'CONFIRMED' }]]);
  assert.equal(ui.find(n => n.props.className === 'abtn order-send').props.disabled, false);
});
test('active filters show as removable chips, each dropping only itself', () => {
  const ui = screen('ALL', {
    filters: { q: 'sadia', product: 7, size: 'XL', payment: 'PAID', zone: 'OUTSIDE_DHAKA', range: 'custom', from: '2026-12-01', to: '2026-12-05' },
    products: [{ id: 7, title: 'Vintage Light Blue boxy fit' }],
  });
  const chips = () => ui.nodes().filter(n => n.props.className === 'orders-chip' && typeof n.props['aria-label'] === 'string' && n.props['aria-label'].startsWith('Remove filter'));
  assert.equal(chips().length, 6);
  assert.ok(chips().some(n => n.props['aria-label'] === 'Remove filter Size XL'));
  assert.ok(chips().some(n => n.props['aria-label'] === 'Remove filter Vintage Light Blue boxy fit'));
  // removing the size keeps the product, the zone and the custom dates
  chips().find(n => n.props['aria-label'] === 'Remove filter Size XL').props.onClick();
  assert.deepEqual(ui.pushed, ['/admin/orders?tab=ALL&q=sadia&product=7&payment=PAID&zone=OUTSIDE_DHAKA&range=custom&from=2026-12-01&to=2026-12-05&t=preview']);
  // (props are static in this harness, so the chips themselves still describe the URL we came
  // from — what matters is that the navigation carried every filter except the removed one)
  assert.ok(!ui.pushed[0].includes('size='));
  assert.ok(ui.pushed[0].includes('from=2026-12-01'));
});
test('booked open orders link to real parcel details and closed orders stay disabled', () => {
  const ui = screen('ALL', { initialStatus: 'SHIPPED' });
  assert.equal(ui.find(n => n.props.className === 'abtn order-send').props.disabled, true);
  // The delivered fixture stays closed even though it has a CID.
  assert.equal(ui.nodes().some(n => n.props.className === 'abtn order-parcel'), false);
  const shipped = screen('ALL', { secondStatus: 'SHIPPED' });
  assert.equal(shipped.find(n => n.props.className === 'abtn order-parcel').props.href, '/admin/orders/2?t=preview');
});

test('READY and PREORDER are server-filtered tabs, not browser-side filters', () => {
  // lib/admin-workflow.orderTabWhere() builds the query; the client only marks the tab active.
  const ui = screen('READY', { initialStatus: 'CONFIRMED', secondStatus: 'PACKED' });
  const tabs = ui.nodes().filter(n => n.type === 'button' && n.props.className?.startsWith('orders-status-tab'));
  assert.equal(tabs[3].props['aria-pressed'], true);
  assert.equal(tabs[0].props['aria-pressed'], false);
  // whatever the server sent for the tab is rendered verbatim — no second filter pass
  assert.deepEqual(ui.cards(), ['Order ORD-1', 'Order ORD-2']);
  assert.equal(screen('PREORDER').cards().length, 2);
});
test('phone gets a floating filter button that opens a sheet using the same fields', () => {
  const ui = screen();
  assert.equal(ui.nodes().some(n => n.props.role === 'dialog'), false);
  const fab = ui.find(n => typeof n.props.className === 'string' && n.props.className.startsWith('orders-fab'));
  fab.props.onClick();
  const sheet = ui.find(n => n.props.role === 'dialog');
  assert.equal(sheet.props['aria-modal'], 'true');
  assert.deepEqual(sheet.props.className, 'orders-sheet');
  // the same definition, so mobile cannot lose a filter the desktop panel has
  ui.find(n => n.props['aria-label'] === 'Filter by product');
  ui.find(n => n.props['aria-label'] === 'Filter by size');
  ui.find(n => n.type === 'button' && n.props.children === 'Show results').props.onClick();
  assert.deepEqual(ui.pushed, ['/admin/orders?tab=ALL&t=preview']);
  // and the floating button carries the active-filter count, so it is visible without opening
  const filtered = screen('ALL', { filters: { q: '', product: 7, size: '', payment: '', zone: '', range: '', from: '', to: '' } });
  assert.equal(filtered.find(n => n.props.className === 'orders-fab-count').props.children, 1);
});

test('dashboard queue context leaves its server-filtered subset when switching tabs', () => {
  const ui = screen('READY', { initialStatus: 'CONFIRMED', initialQueue: 'ready to send' });
  ui.find(n => n.type === 'button' && n.props.className?.startsWith('orders-status-tab') && n.props['aria-pressed'] === false).props.onClick();
  assert.deepEqual(ui.pushed, ['/admin/orders?tab=ALL&t=preview']);
});

test('mini internal note saves only adminNote and displays the saved text', async () => {
  const calls = [];
  const ui = screen('ALL', { request: async (url, opts) => { calls.push([url, JSON.parse(opts.body)]); return { ok: true, json: async () => ({ ok: true, order: { adminNote: 'Call after 5 PM' } }) }; } });
  ui.find(n => n.props['aria-label'] === 'Add internal note for ORD-1').props.onClick();
  ui.find(n => n.props['aria-label'] === 'Internal note for ORD-1').props.onChange({ target: { value: 'Call after 5 PM' } });
  await ui.find(n => n.type === 'button' && n.props.children === 'Save note').props.onClick();
  assert.deepEqual(calls, [['/api/admin/orders/1', { adminNote: 'Call after 5 PM' }]]);
  ui.find(n => n.props['aria-label'] === 'Edit internal note for ORD-1');
  ui.find(n => n.props.children === 'Call after 5 PM');
});
test('mini note failure retains draft and cancellation warns before discarding it', async () => {
  const ui = screen('ALL', { confirmResult: false });
  ui.find(n => n.props['aria-label'] === 'Add internal note for ORD-1').props.onClick();
  ui.find(n => n.props['aria-label'] === 'Internal note for ORD-1').props.onChange({ target: { value: 'Keep this draft' } });
  await ui.find(n => n.type === 'button' && n.props.children === 'Save note').props.onClick();
  assert.equal(ui.find(n => n.props['aria-label'] === 'Internal note for ORD-1').props.value, 'Keep this draft');
  ui.find(n => n.props.role === 'alert');
  ui.find(n => n.type === 'button' && n.props.children === 'Cancel').props.onClick();
  assert.equal(ui.find(n => n.props['aria-label'] === 'Internal note for ORD-1').props.value, 'Keep this draft');
  assert.equal(ui.find(n => n.type === 'button' && n.props.children === 'Save note').props.disabled, false);
});
test('mini note save shares the row mutation lock and prevents double submits', async () => {
  let resolve, calls = 0;
  const ui = screen('ALL', { request: () => { calls++; return new Promise(r => { resolve = r; }); } });
  ui.find(n => n.props['aria-label'] === 'Add internal note for ORD-1').props.onClick();
  ui.find(n => n.props['aria-label'] === 'Internal note for ORD-1').props.onChange({ target: { value: 'Draft' } });
  const button = ui.find(n => n.type === 'button' && n.props.children === 'Save note');
  const saving = button.props.onClick(); await button.props.onClick(); assert.equal(calls, 1);
  resolve({ ok: true, json: async () => ({ ok: true, order: { adminNote: 'Draft' } }) }); await saving;
  ui.find(n => n.props['aria-label'] === 'Edit internal note for ORD-1');
});

test('account 2 is sent for single and bulk bookings, cancellation makes no request', async () => {
  const requests = [];
  const ui = screen('ALL', {initialStatus:'CONFIRMED', account:'secondary', request: async (url, opts) => {
    requests.push([url, JSON.parse(opts.body)]);
    return {ok:true,json:async () => url.endsWith('/bulk') ? {sent:1,failed:0} : {ok:true,consignment:{consignment_id:123}}};
  }});
  await ui.find(n => n.props.className === 'abtn order-send').props.onClick();
  assert.equal(requests[0][1].account,'secondary');
  ui.find(n => n.props['aria-label'] === 'Select ORD-1').props.onChange();
  await ui.find(n => n.type === 'button' && n.props.children === 'Send to Steadfast').props.onClick();
  assert.equal(requests[1][1].account,'secondary');
  const cancelled = screen('ALL',{initialStatus:'CONFIRMED',account:null,request:async () => {throw Error('must not call')}});
  await cancelled.find(n => n.props.className === 'abtn order-send').props.onClick();
  assert.equal(cancelled.find(n => n.props.className === 'abtn order-send').props.disabled,false);
});

test('account 3 is named correctly and sent to single and bulk booking endpoints', async () => {
  const requests = [], confirmations = [];
  const ui = screen('ALL', {initialStatus:'CONFIRMED', account:'tertiary', confirm: message => confirmations.push(message), request: async (url, opts) => {
    requests.push([url, JSON.parse(opts.body)]);
    return {ok:true,json:async () => url.endsWith('/bulk') ? {sent:1,failed:0} : {ok:true,consignment:{consignment_id:123}}};
  }});
  await ui.find(n => n.props.className === 'abtn order-send').props.onClick();
  assert.equal(requests[0][1].account,'tertiary'); assert.match(confirmations[0],/Account 3/);
  ui.find(n => n.props['aria-label'] === 'Select ORD-1').props.onChange();
  await ui.find(n => n.type === 'button' && n.props.children === 'Send to Steadfast').props.onClick();
  assert.equal(requests[1][1].account,'tertiary'); assert.match(confirmations[1],/Account 3/);
});
