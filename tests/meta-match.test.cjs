/* Meta match data: the Events Manager diagnostic this shop was seeing
   ("Send missing user data parameters … AddToCart, ViewContent, InitiateCheckout")
   comes from events that carry only fbp/IP/UA, and from identifiers that are sent in a
   format Meta can never hash-match. These tests pin both halves down:
     1. lib/meta-match.ts normalises every identifier before it is hashed (a local BD
        number must become 880…, a Bangla-only name must be dropped, a private IP must
        not be sent at all).
     2. lib/capi.ts assembles user_data with at least external_id always, and reports
        honestly whether a *counted* identifier (em/ph/fn/ln/ct/st/zp) is present.
*/
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { loader } = require('./load-ts.cjs');

const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');
const match = () => loader()('lib/meta-match.ts');

test('BD phone numbers are sent to Meta with the country code, digits only', () => {
  const { metaPhone } = match();
  // Meta looks for 8801676450711. The local form (which the shop stores) never matched.
  assert.equal(metaPhone('01676450711'), '8801676450711');
  assert.equal(metaPhone('+880 1676-450711'), '8801676450711');
  assert.equal(metaPhone('8801676450711'), '8801676450711');
  assert.equal(metaPhone('008801676450711'), '8801676450711');
  assert.equal(metaPhone('1676450711'), '8801676450711');
  assert.equal(metaPhone(''), undefined);
  assert.equal(metaPhone(null), undefined);
  assert.equal(metaPhone('123'), undefined);
});

test('emails are trimmed/lowercased; junk is dropped instead of hashed', () => {
  const { metaEmail } = match();
  assert.equal(metaEmail('  User@Example.TEST '), 'user@example.test');
  assert.equal(metaEmail('not-an-email'), undefined);
  assert.equal(metaEmail('a@b'), undefined);
  assert.equal(metaEmail(undefined), undefined);
});

test('first and last name are split and latin-only; a Bangla-only name is dropped', () => {
  const { metaPersonName } = match();
  assert.deepEqual(metaPersonName('Md. Rakib Hasan'), { fn: 'md', ln: 'hasan' });
  assert.deepEqual(metaPersonName('Rakib'), { fn: 'rakib' });
  // hashing a Bangla name would produce a value Meta can never match — omit it
  assert.deepEqual(metaPersonName('মোঃ রাকিব হাসান'), {});
  assert.deepEqual(metaPersonName(''), {});
});

test('a placeholder or private IP is not forwarded as a match signal', () => {
  const { metaIp } = match();
  assert.equal(metaIp('0.0.0.0'), undefined); // getClientIp() fallback when no proxy header
  assert.equal(metaIp('192.168.0.7'), undefined);
  assert.equal(metaIp('10.1.2.3'), undefined);
  assert.equal(metaIp('172.16.5.5'), undefined);
  assert.equal(metaIp('127.0.0.1'), undefined);
  assert.equal(metaIp('::1'), undefined);
  assert.equal(metaIp('103.108.144.10'), '103.108.144.10');
  assert.equal(metaIp('::ffff:103.108.144.10'), '103.108.144.10');
  assert.equal(metaIp('junk'), undefined);
});

test('fbp/fbc are validated and an fbc is rebuilt from a click id', () => {
  const { metaFbp, metaFbc, metaFbcFromClid } = match();
  assert.equal(metaFbp('fb.1.1798282885123.1234567890'), 'fb.1.1798282885123.1234567890');
  assert.equal(metaFbp('nope'), undefined);
  assert.equal(metaFbc('fb.1.1798282885123.AbCdEf-123'), 'fb.1.1798282885123.AbCdEf-123');
  assert.equal(metaFbc('javascript:alert(1)'), undefined);
  // the ad click is known but the pixel never wrote _fbc (fbevents.js loads after load)
  assert.equal(metaFbcFromClid('AbCdEf123', 1798282885123), 'fb.1.1798282885123.AbCdEf123');
  assert.equal(metaFbcFromClid('x'), undefined);
});

test('CAPI user_data always carries external_id and hashes the normalised values', () => {
  const { buildMetaUserData } = loader({
    './db': { db: {} }, './settings': { getSettings: async () => ({}), envFallback: () => ({}) }, './outbound-budget': { acquireOutbound: () => () => {} },
  })('lib/capi.ts');
  const guest = buildMetaUserData({ visitorId: 'u_9f2c', clientIp: '103.108.144.10', userAgent: 'UA/1', fbp: 'fb.1.1798282885123.99', fbclid: 'AbCdEf123' });
  // an anonymous AddToCart still joins one stable Meta profile
  assert.deepEqual(guest.userData.external_id, [sha('u_9f2c')]);
  assert.equal(guest.userData.fbp, 'fb.1.1798282885123.99');
  assert.ok(guest.userData.fbc.startsWith('fb.1.'));
  assert.equal(guest.userData.country[0], 'bd');
  // …and we honestly report that no *counted* identifier is present
  assert.deepEqual(guest.pii, []);
  assert.equal(require('./load-ts.cjs').loader()('lib/meta-match.ts').hasMetaPii(guest.pii), false);

  const customer = buildMetaUserData({
    visitorId: 'u_9f2c', externalId: '01676450711', phone: '01676450711', email: ' User@Example.Test ',
    name: 'Md. Rakib Hasan', clientIp: '0.0.0.0', userAgent: 'UA/1',
  });
  assert.deepEqual(customer.userData.ph, [sha('8801676450711')]);
  assert.deepEqual(customer.userData.em, [sha('user@example.test')]);
  assert.deepEqual(customer.userData.fn, [sha('md')]);
  assert.deepEqual(customer.userData.ln, [sha('hasan')]);
  // both ids, so a guest event and the later order land on one profile
  assert.deepEqual(customer.userData.external_id, [sha('u_9f2c'), sha('01676450711')]);
  // 0.0.0.0 is not a match signal
  assert.equal(customer.userData.client_ip_address, undefined);
  assert.deepEqual(customer.pii.sort(), ['em', 'fn', 'ln', 'ph']);
});

test('a CAPI send logs which match keys went out, and flags a PII-less event', async () => {
  const logs = []; let body; const infos = [];
  const db = { trackingEvent: { create: async ({ data }) => logs.push(data) } };
  const load = loader({
    './db': { db },
    './settings': { getSettings: async () => ({}), envFallback: () => ({ integrations: { metaPixelId: '123456', metaAccessToken: 'tok' } }) },
    './outbound-budget': { acquireOutbound: () => () => {} },
  });
  const { sendCapi } = load('lib/capi.ts');
  const oldFetch = global.fetch; const oldInfo = console.info;
  try {
    global.fetch = async (_url, opts) => { body = JSON.parse(opts.body); return { ok: true, json: async () => ({ events_received: 1 }) }; };
    console.info = (...a) => infos.push(a.join(' '));
    const res = await sendCapi({ eventName: 'AddToCart', eventId: 'ev_1', userData: { visitorId: 'u_9f2c', fbp: 'fb.1.1798282885123.99' } });
    assert.equal(res.ok, true);
    assert.deepEqual(res.matchKeys, body.data[0].user_data ? Object.keys(body.data[0].user_data) : []);
    assert.deepEqual(logs[0] && JSON.parse(logs[0].payload).piiKeys, []);
    assert.match(infos.join('\n'), /no PII match key/);
    // unknown/garbage identifiers never reach Meta as noise
    await sendCapi({ eventName: 'AddToCart', eventId: 'ev_2', userData: { phone: 'n/a', email: 'x', name: '??', clientIp: '127.0.0.1', fbp: 'x', fbc: 'y' } });
    const sent = body.data[0].user_data;
    for (const key of ['ph', 'em', 'fn', 'ln', 'client_ip_address', 'fbp', 'fbc']) assert.equal(sent[key], undefined, key);
  } finally { global.fetch = oldFetch; console.info = oldInfo; }
});

test('the browser and the head snippet share one visitor id; the route reads cookie fallbacks', () => {
  const layout = fs.readFileSync('app/layout.tsx', 'utf8');
  const store = fs.readFileSync('components/store.tsx', 'utf8');
  const route = fs.readFileSync('app/api/track/event/route.ts', 'utf8');
  const checkout = fs.readFileSync('app/api/checkout/route.ts', 'utf8');
  const purchase = fs.readFileSync('lib/meta-purchase.ts', 'utf8');
  // _fbp exists BEFORE fbevents.js (which is deferred to window load), and the pixel's
  // init carries external_id so guest events are attributable from the first pageview.
  assert.match(layout, /id="sz-match-boot"/);
  assert.match(layout, /_fbp=fb\.1\./);
  assert.match(layout, /sz_uid=u_/);
  assert.match(layout, /fbq\('init','\$\{pixelId\}',\(function\(\)\{[\s\S]{0,400}o\.external_id=u/);
  // store: same id in the browser pixel, in every event POST, and in the order attribution
  assert.match(store, /uid: getVisitorId\(\)/);
  assert.match(store, /email: getTrackingEmail\(\) \|\| undefined, fullName: getTrackingName\(\) \|\| undefined/);
  assert.match(store, /attr\.uid = getVisitorId\(\)/);
  assert.match(store, /export function setTrackingEmail|export function setTrackingEmail\(/);
  // server: cookies fill in what a beacon/older client did not send
  assert.match(route, /metaFbp\(jar\._fbp\)/);
  assert.match(route, /metaExternalId\(jar\.sz_uid\)/);
  assert.match(route, /metaFbcFromClid\(body\.fbclid \|\| jar\.sz_fbclid\)/);
  // the checkout keeps the visitor id and the Purchase joins the same profile
  assert.match(checkout, /"fbclid", "fbp", "fbc", "uid"/);
  assert.match(purchase, /visitorId: typeof attribution\.uid === "string"/);
});
