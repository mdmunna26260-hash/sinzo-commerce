/* SMTP (Gmail) behaviour, with nodemailer replaced by a fake transport.
   Two things used to be untestable and unobservable:
     1. `secure` did not follow the PORT, so port 465 (implicit TLS) failed while 587 worked —
        and the Settings UI has no `secure` field to fix it by hand.
     2. every send failure was swallowed by the caller's `.catch(() => {})`, so "customer never
        got the confirmation" looked identical to "customer gave no email".
   These tests pin both: the transport options per port, and a MAIL row in Admin → Logs. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader } = require('./load-ts.cjs');

function harness({ smtp = { host: 'smtp.gmail.com', port: '587', user: 'store@gmail.com', pass: 'app-password' }, sendFails = false, verifyFails = false } = {}) {
  const logs = [];
  const transports = [];
  const nodemailer = {
    createTransport: (options) => {
      const transport = {
        options,
        verify: async () => { if (verifyFails) throw new Error('Invalid login: 535-5.7.8 Username and Password not accepted'); return true; },
        sendMail: async (mail) => {
          transport.mail = mail;
          if (sendFails) throw new Error('Connection timeout');
          return { messageId: 'test@1' };
        },
      };
      transports.push(transport);
      return transport;
    },
  };
  const settings = {
    getSettings: async () => ({ notifications: { smtp, notifyEmail: 'owner@example.com' }, store: { name: 'SINZO' } }),
    envFallback: (s) => s,
  };
  const logsModule = { logApp: async (level, kind, message, meta) => { logs.push({ level, kind, message, meta }); } };
  const db = { notification: { create: async () => ({}) }, setting: { findMany: async () => [] } };
  const load = loader({ nodemailer, './db': { db }, './settings': settings, './logs': logsModule, '@/lib/settings': settings, '@/lib/logs': logsModule, '@/lib/notify': { storeUrl: () => 'https://sinzo.test' }, '@/lib/db': { db } });
  return { logs, transports, load };
}

test('port 587 uses STARTTLS and port 465 uses implicit TLS — no hidden flag involved', async () => {
  for (const [port, secure] of [['587', false], ['465', true], ['', false]]) {
    const h = harness({ smtp: { host: 'smtp.gmail.com', port, user: 'store@gmail.com', pass: 'x' } });
    const { emailCustomerOrder } = h.load('lib/notify.ts');
    const r = await emailCustomerOrder('buyer@example.com', 'Rafi', { code: 'SZ-1', total: 2000, area: 'INSIDE_DHAKA', items: [{ title: 'Tee', qty: 1, price: 2000 }] });
    assert.equal(r.ok, true);
    assert.equal(h.transports[0].options.secure, secure, 'port ' + (port || 'default'));
    assert.equal(h.transports[0].options.port, Number(port) || 587);
  }
});

test('a failed customer email writes an ERROR row for Admin → Logs → MAIL', async () => {
  const h = harness({ sendFails: true });
  const { emailCustomerOrder } = h.load('lib/notify.ts');
  const r = await emailCustomerOrder('buyer@example.com', 'Rafi', { code: 'SZ-2', total: 1200, area: 'INSIDE_DHAKA', items: [] });
  assert.deepEqual(r, { configured: true, ok: false });
  const row = h.logs.find((l) => l.level === 'ERROR' && l.kind === 'MAIL');
  assert.ok(row, 'expected a MAIL error row');
  assert.match(row.message, /SMTP send failed/);
  assert.equal(row.meta.to, 'buyer@example.com');
  assert.match(String(row.meta.error), /Connection timeout/);
});

test('a good send logs nothing (the log is for failures, not a tape of every mail)', async () => {
  const h = harness();
  const { emailCustomerOrder } = h.load('lib/notify.ts');
  await emailCustomerOrder('buyer@example.com', 'Rafi', { code: 'SZ-3', total: 900, area: 'OUTSIDE_DHAKA', items: [] });
  assert.equal(h.logs.length, 0);
  assert.equal(h.transports[0].mail.subject, 'SINZO: Order SZ-3 confirmed');
});

test('SMTP not configured is a WARN with the order code, not silence', async () => {
  const h = harness({ smtp: {} });
  const { emailCustomerOrder } = h.load('lib/notify.ts');
  const r = await emailCustomerOrder('buyer@example.com', 'Rafi', { code: 'SZ-4', total: 500, area: 'INSIDE_DHAKA', items: [] });
  assert.deepEqual(r, { configured: false });
  const row = h.logs.find((l) => l.level === 'WARN' && l.kind === 'MAIL');
  assert.ok(row);
  assert.equal(row.meta.order, 'SZ-4');
});

test('the admin test button separates "login rejected" from "send failed"', async () => {
  const badLogin = harness({ verifyFails: true });
  const first = await badLogin.load('lib/mailer.ts').sendTestMail('owner@example.com');
  assert.equal(first.ok, false);
  assert.equal(first.stage, 'verify');
  assert.equal(badLogin.transports[0].mail, undefined, 'nothing may be sent when verify fails');
  assert.match(String(badLogin.logs[0].meta.error), /535/);

  const badSend = harness({ sendFails: true });
  const second = await badSend.load('lib/mailer.ts').sendTestMail('owner@example.com');
  assert.equal(second.stage, 'send');

  const good = harness();
  const third = await good.load('lib/mailer.ts').sendTestMail('owner@example.com');
  assert.equal(third.ok, true);
  assert.equal(good.logs[0].level, 'INFO');
  assert.equal(good.transports[0].options.secure, false);
});

test('the test button honours 465 too, and refuses to send without an address', async () => {
  const h = harness({ smtp: { host: 'smtp.gmail.com', port: '465', user: 'store@gmail.com', pass: 'x' } });
  const r = await h.load('lib/mailer.ts').sendTestMail('owner@example.com');
  assert.equal(r.ok, true);
  assert.equal(h.transports[0].options.secure, true);

  const empty = harness({ smtp: {} });
  const none = await empty.load('lib/mailer.ts').sendTestMail('owner@example.com');
  assert.deepEqual(none, { ok: false, transport: false, error: 'SMTP not configured (Settings → Notifications)' });
});

test('every SMTP transport in the repo decides TLS from the port (one rule, five files)', () => {
  const fs = require('node:fs');
  const files = ['lib/notify.ts', 'lib/mailer.ts', 'lib/campaign.ts', 'lib/review-request.ts', 'lib/abandoned-recovery.ts'];
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    if (!/createTransport/.test(src)) continue;
    assert.match(src, /465/, file + ' must handle port 465 (implicit TLS)');
  }
});
