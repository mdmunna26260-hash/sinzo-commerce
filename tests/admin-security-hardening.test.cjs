const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { loader } = require('./load-ts.cjs');

const NextResponse = { json(body, init) { return { body, status: init?.status || 200, cookies: { set() {} } }; } };
const response = { 'next/server': { NextResponse } };
const prod = { NODE_ENV: 'production', SESSION_SECRET: 'test-production-session-secret' };
const request = (url, data, headers = {}) => new Request('https://shop.example' + url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(data) });

test('unconfigured SMTP never returns a reset URL even in production', async () => {
  const load = loader({ '@/lib/settings': { getSettings: async () => ({ notifications: {}, store: { name: 'Shop' } }), envFallback: x => x }, '@/lib/notify': { storeUrl: () => 'https://shop.example' } }, prod);
  const result = await load('lib/mailer.ts').sendAdminResetEmail('admin@example.test', 'synthetic-secret');
  assert.equal(result.ok, false);
  assert.equal(result.devPreviewUrl, undefined);
  assert.equal(JSON.stringify(result).includes('synthetic-secret'), false);
});

test('forgot-password responses do not expose URL or account status, and clear unsent tokens', async () => {
  let cleared = false;
  const db = { user: {
    findFirst: async ({ where }) => where.email === 'admin@example.test' ? { id: 1, email: where.email } : null,
    findMany: async () => [], update: async () => ({}), updateMany: async ({ where, data }) => { assert.equal(where.id, 1); assert.ok(where.resetToken); assert.equal(data.resetToken, null); cleared = true; return { count: 1 }; },
  } };
  const load = loader({ ...response, '@/lib/db': { db }, '@/lib/auth': { rateLimit: () => true, rateLimitPeek: () => true, rateLimitHit() {} }, '@/lib/ua': { getClientIp: () => '127.0.0.1' }, '@/lib/mailer': { sendAdminResetEmail: async () => ({ ok: false, devPreviewUrl: 'secret-url' }) } }, prod);
  const route = load('app/api/admin/forgot-password/route.ts');
  const known = await route.POST(request('/api/admin/forgot-password', { email: 'admin@example.test' }));
  const unknown = await route.POST(request('/api/admin/forgot-password', { email: 'unknown@example.test' }));
  assert.deepEqual(known.body, { ok: true });
  assert.deepEqual(unknown.body, known.body);
  assert.equal(cleared, true);
});

test('password policy enforces 12 characters and bcrypt 72-byte boundary', () => {
  const { validAdminPassword: valid } = loader()('lib/admin-password.ts');
  assert.equal(valid('short'), false);
  assert.equal(valid('long-enough-password'), true);
  assert.equal(valid('x'.repeat(72)), true);
  assert.equal(valid('x'.repeat(73)), false);
  assert.equal(valid('আ'.repeat(25)), false);
  assert.equal(valid({ length: 20 }), false);
});

test('reset password atomically consumes an unexpired token and revokes sessions', async () => {
  const token = 'synthetic-reset-token-for-testing-0123456789';
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  let stored = hash; let saved;
  const db = { user: { updateMany: async ({ where, data }) => {
    assert.equal(where.active, true); assert.ok(where.resetTokenExpires.gt instanceof Date);
    if (where.resetToken !== stored) return { count: 0 };
    stored = null; saved = data; return { count: 1 };
  } } };
  const load = loader({ ...response, '@/lib/db': { db }, '@/lib/auth': { rateLimit: () => true }, '@/lib/ua': { getClientIp: () => '127.0.0.1' } }, prod);
  const { POST } = load('app/api/admin/reset-password/route.ts');
  const body = { token, newPassword: 'A-secure-password-123' };
  const results = await Promise.all([POST(request('/api/admin/reset-password', body)), POST(request('/api/admin/reset-password', body))]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 400]);
  assert.equal(saved.resetToken, null); assert.deepEqual(saved.sessionVersion, { increment: 1 });
  assert.equal(await bcrypt.compare(body.newPassword, saved.password), true);
});

test('enabled 2FA with missing secret cannot fall back to password-only login', async () => {
  const user = { id: 1, email: 'admin@example.test', name: 'Admin', role: 'ADMIN', active: true, password: bcrypt.hashSync('correct-password', 4), twoFactorEnabled: true, twoFactorSecret: null, sessionVersion: 0 };
  const load = loader({ ...response, '@/lib/turnstile': { verifyTurnstile: async () => true }, '@/lib/db': { db: { user: { findFirst: async () => user } } }, '@/lib/ua': { getClientIp: () => '127.0.0.1' }, '@/lib/auth': { rateLimit: () => true, rateLimitPeek: () => true, rateLimitHit() {}, rateLimitReset() {}, logAudit: async () => {}, createToken: () => { throw Error('must not issue token'); }, sessionTicket: () => { throw Error('must not issue ticket'); } } }, prod);
  const result = await load('app/api/admin/login/route.ts').POST(request('/api/admin/login', { email: user.email, password: 'correct-password' }));
  assert.equal(result.status, 403); assert.equal(result.body.ok, undefined);
});

test('admin login rejects failed Turnstile verification before credential lookup', async () => {
  let lookedUp = false;
  const load = loader({ ...response, '@/lib/turnstile': { verifyTurnstile: async () => false }, '@/lib/db': { db: { user: { findFirst: async () => { lookedUp = true; } } } }, '@/lib/ua': { getClientIp: () => '127.0.0.1' }, '@/lib/auth': { rateLimit: () => true } }, prod);
  const result = await load('app/api/admin/login/route.ts').POST(request('/api/admin/login', { email: 'admin@example.test', password: 'password', turnstileToken: 'invalid' }));
  assert.equal(result.status, 403);
  assert.equal(lookedUp, false);
});

test('2FA settings require password, prevent replacing enabled 2FA, and protect logout-all token', async () => {
  const { codeFor, newSecret } = loader()('lib/totp.ts');
  const secret = newSecret();
  const user = { id: 1, email: 'admin@example.test', name: 'Admin', role: 'ADMIN', password: bcrypt.hashSync('correct-password', 4), twoFactorEnabled: true, twoFactorSecret: secret, recoveryCodes: '', sessionVersion: 0 };
  let writes = 0;
  const db = { user: { findUnique: async () => ({ ...user }), updateMany: async () => { writes++; return { count: 1 }; }, update: async () => ({ ...user, sessionVersion: 1 }) } };
  const load = loader({ ...response, 'qrcode': { toDataURL: async () => 'qr' }, '@/lib/db': { db }, '@/lib/admin-guard': { requirePerm: async () => ({ user }) }, '@/lib/db-ensure': { ensureExtraTables: async () => {} }, '@/lib/ua': { getClientIp: () => '127.0.0.1' }, '@/lib/auth': { rateLimit: () => true, logAudit: async () => {}, createToken: () => 'secret-token', sessionCookie: token => ({ name: 'sz_session', value: token }) }, '@/lib/logs': { logApp: async () => {} } }, prod);
  const { POST } = load('app/api/admin/security/route.ts');
  const call = b => POST(request('/api/admin/security', b));
  assert.equal((await call({ action: 'disable', code: codeFor(secret), password: 'wrong' })).status, 403);
  assert.equal((await call({ action: 'enable', secret: newSecret(), code: codeFor(secret), password: 'correct-password' })).status, 409);
  assert.equal((await call({ action: 'setup' })).status, 409);
  assert.equal(writes, 0);
  const logout = await call({ action: 'logout_all' });
  assert.equal(logout.status, 200); assert.equal(logout.body.token, undefined);
});

test('2FA TOTP rejects missing secret even when code matches empty key', () => {
  const { codeFor, verifyTotp } = loader()('lib/totp.ts');
  assert.equal(verifyTotp('', codeFor('')), false);
});

test('admin mutation origin checks reject cross-site and sibling origins', () => {
  const { isSafeAdminRequest: safe } = loader()('lib/admin-request.ts');
  assert.equal(safe(request('/api/admin/settings', {}, { origin: 'https://shop.example', 'sec-fetch-site': 'same-origin' })), true);
  assert.equal(safe(request('/api/admin/settings', {}, { origin: 'https://evil.example', 'sec-fetch-site': 'same-site' })), false);
  assert.equal(safe(request('/api/admin/settings', {}, { 'sec-fetch-site': 'cross-site' })), false);
  assert.equal(safe(request('/api/admin/settings', {}, { origin: 'null' })), false);
  assert.equal(safe(request('/api/admin/settings', {})), true); // non-browser clients
});

test('2FA enrollment and disable succeed only with the correct current credentials', async () => {
  const { codeFor } = loader()('lib/totp.ts');
  const user = { id: 7, email: 'admin@example.test', name: 'Admin', role: 'ADMIN', password: bcrypt.hashSync('correct-password', 4), twoFactorEnabled: false, twoFactorSecret: null, recoveryCodes: null, sessionVersion: 0 };
  const db = { user: { findUnique: async () => ({ ...user }), updateMany: async ({ where, data }) => {
    if (where.twoFactorEnabled !== user.twoFactorEnabled || where.password !== user.password) return { count: 0 };
    Object.assign(user, data); return { count: 1 };
  } } };
  const load = loader({ ...response, 'qrcode': { toDataURL: async () => 'qr' }, '@/lib/db': { db }, '@/lib/admin-guard': { requirePerm: async () => ({ user }) }, '@/lib/db-ensure': { ensureExtraTables: async () => {} }, '@/lib/ua': { getClientIp: () => '127.0.0.1' }, '@/lib/auth': { rateLimit: () => true, logAudit: async () => {} }, '@/lib/logs': { logApp: async () => {} } }, prod);
  const { POST } = load('app/api/admin/security/route.ts');
  const call = b => POST(request('/api/admin/security', b));
  const setup = await call({ action: 'setup' });
  assert.equal(setup.status, 200);
  const code = codeFor(setup.body.secret);
  assert.equal((await call({ action: 'enable', secret: setup.body.secret, code, password: 'wrong' })).status, 403);
  const enabled = await call({ action: 'enable', secret: setup.body.secret, code, password: 'correct-password' });
  assert.equal(enabled.status, 200); assert.equal(enabled.body.codes.length, 6);
  assert.equal((await call({ action: 'disable', code: 'not-a-code', password: 'correct-password' })).status, 400);
  assert.equal((await call({ action: 'disable', code, password: 'correct-password' })).status, 200);
  assert.equal(user.twoFactorEnabled, false);
});

test('admin guard rejects cross-origin mutations before accessing authentication', async () => {
  let accessed = false;
  const load = loader({ ...response, './auth': { getSessionUser: async () => { accessed = true; return null; } } });
  const guard = load('lib/admin-guard.ts');
  const denied = await guard.requirePerm('settings', request('/api/admin/settings', {}, { origin: 'https://attacker.example' }));
  assert.equal(denied.res.status, 403);
  assert.equal(accessed, false);
});

test('admin origin check accepts the canonical external origin behind an internal proxy URL', () => {
  const { isSafeAdminRequest: safe } = loader({}, { NODE_ENV: 'production' })('lib/admin-request.ts');
  const proxied = (origin, extra = {}) => new Request('http://0.0.0.0:3000/api/admin/products', { method: 'POST', headers: { origin, ...extra } });
  assert.equal(safe(proxied('https://sinzooffcial.com', { 'sec-fetch-site': 'same-origin' })), true);
  assert.equal(safe(proxied('https://sinzooffcial.com', { 'sec-fetch-site': 'cross-site' })), false);
  assert.equal(safe(proxied('https://sinzooffcial.com.evil.example')), false);
  assert.equal(safe(proxied('http://sinzooffcial.com')), false);
  assert.equal(safe(proxied('https://sinzooffcial.com:444')), false);
  assert.equal(safe(proxied('https://sinzooffcial.com/path')), false);
  assert.equal(safe(proxied('https://user@sinzooffcial.com')), false);
  assert.equal(safe(proxied('https://attacker.example', { host: 'attacker.example', 'x-forwarded-host': 'attacker.example', 'x-forwarded-proto': 'https' })), false);
});

test('only explicitly configured external and Vercel deployment origins are trusted', () => {
  const { isSafeAdminRequest: safe } = loader({}, { NODE_ENV: 'test', NEXT_PUBLIC_SITE_URL: 'https://shop.example', ADMIN_ALLOWED_ORIGINS: 'https://preview.example, https://staging.example', VERCEL_URL: 'specific-project.vercel.app' })('lib/admin-request.ts');
  const proxied = origin => new Request('http://localhost:3000/api/admin/products', { method: 'POST', headers: { origin } });
  for (const origin of ['https://shop.example', 'https://preview.example', 'https://staging.example', 'https://specific-project.vercel.app']) assert.equal(safe(proxied(origin)), true, origin);
  for (const origin of ['https://evil.example', 'https://other-project.vercel.app', 'https://preview.example.evil.test', 'null']) assert.equal(safe(proxied(origin)), false, origin);
  const badConfig = loader({}, { NODE_ENV: 'test', VERCEL_URL: 'attacker.example/path' })('lib/admin-request.ts');
  assert.equal(badConfig.isSafeAdminRequest(proxied('https://attacker.example')), false);
});
