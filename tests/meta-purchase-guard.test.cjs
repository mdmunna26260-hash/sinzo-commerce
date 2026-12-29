const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader } = require('./load-ts.cjs');
const fs = require('node:fs');

/* "Ads Manager shows more purchases than my website." The server can only answer one part of
   that (did WE send more than we should), and these tests pin down the two halves:
   • which hosts may never reach the pixel at all
   • that a blocked send is skipped BEFORE the delivery claim, so nothing is marked "sent"
*/

const guard = () => loader()('lib/meta-guard.ts');

test('only hosts that cannot be the live shop are blocked', () => {
  const g = guard();
  // blocked
  for (const host of ["localhost", "localhost:3000", "127.0.0.1", "127.0.0.1:3000", "0.0.0.0", "[::1]:3000",
    "host.docker.internal", "app:3000", "sinzo.local", "shop.internal", "preview.invalid", "192.168.1.9",
    "10.0.0.4", "172.20.1.1", "169.254.10.1", "dev.test"]) {
    assert.equal(g.isLocalHost(host), true, host);
  }
  // never blocked: real shops, real domains, public IPs, a Vercel PRODUCTION host
  for (const host of ["sinzooffcial.com", "www.sinzooffcial.com", "sinzo-commerce.vercel.app",
    "8.8.4.4", "172.32.0.9", "10.example.com", "localhostshop.com"]) {
    assert.equal(g.isLocalHost(host), false, host);
  }
  // a forwarded-host list keeps the first hop, scheme and port are stripped
  assert.equal(g.normalizeHost("https://SinzoOffcial.com/path?x=1"), "sinzooffcial.com");
  assert.equal(g.normalizeHost("sinzooffcial.com, proxy.internal"), "sinzooffcial.com");
  assert.equal(g.metaPixelBlockReason({ host: "sinzooffcial.com:443" }), null);
  assert.equal(g.metaPixelBlockReason({ host: "" }), null); // unknown host is not a reason to drop a sale
});

test('a Vercel preview deployment can never write a purchase into the live dataset', () => {
  const g = guard();
  assert.equal(g.metaPixelBlockReason({ host: "sinzo-commerce-abc-team.vercel.app", vercelEnv: "preview" }), "preview-deployment");
  assert.equal(g.metaPixelBlockReason({ host: "sinzo-commerce-abc-team.vercel.app", vercelEnv: "production" }), null);
  assert.equal(g.metaPixelBlockReason({ host: "sinzooffcial.com", vercelEnv: "PREVIEW" }), "preview-deployment");
  assert.match(g.metaPixelBlockMessage("preview-deployment", "x.vercel.app"), /preview deployment \(x\.vercel\.app\)/);
  assert.match(g.metaPixelBlockMessage("local-host", "localhost:3000"), /non-production host \(localhost\)/);
});

function purchaseHarness(host) {
  const logs = [];
  const capi = [];
  let claimed = 0;
  const db = {
    trackingEvent: { create: async ({ data }) => { logs.push(data); return data; } },
    metaPurchaseDelivery: {
      findUnique: async () => ({ orderId: 1 }),
      upsert: async () => ({ orderId: 1 }),
      updateMany: async () => { claimed += 1; return { count: 1 }; },
    },
    order: {
      findUnique: async () => ({
        id: 1, code: "ORD-1001", phone: "01712345678", email: "buyer@example.invalid", name: "Buyer",
        total: 1200, ip: "203.0.113.9", attribution: JSON.stringify({ fbp: "fb.1.1.1" }),
        items: [{ productId: 7, qty: 2, price: 600 }],
      }),
    },
  };
  const mocks = {
    './db': { db },
    './capi': { sendCapi: async (evt) => { capi.push(evt); return { ok: true, configured: true }; } },
  };
  return { api: loader(mocks)('lib/meta-purchase.ts'), logs, capi, claims: () => claimed };
}

test('a checkout taken on localhost is logged and skipped, with no courier of the claim touched', async () => {
  const h = purchaseHarness("localhost:3000");
  const result = await h.api.sendOrderPurchase(1, { host: "localhost:3000" });
  assert.equal(result.ok, false);
  assert.equal(result.skipped, true);
  assert.equal(result.reason, "local-host");
  assert.equal(h.capi.length, 0);          // Meta never saw it
  assert.equal(h.claims(), 0);             // nothing marked as "already sent"
  assert.equal(h.logs.length, 1);
  assert.equal(h.logs[0].name, "Purchase");
  assert.equal(h.logs[0].ok, false);
  assert.match(h.logs[0].error, /^skipped: non-production host \(localhost\)/);
});

test('a real visitor still sends exactly one Purchase, keyed by the order code', async () => {
  const h = purchaseHarness("sinzooffcial.com");
  const result = await h.api.sendOrderPurchase(1, { host: "sinzooffcial.com", url: "https://sinzooffcial.com/order/success?code=ORD-1001" });
  assert.equal(result.ok, true);
  assert.equal(h.capi.length, 1);
  assert.equal(h.capi[0].eventName, "Purchase");
  // the SAME id the browser pixel uses for this order (see meta-purchase-identity) → Meta dedupes
  assert.equal(h.capi[0].eventId, "ORD-1001");
  assert.equal(h.capi[0].customData.order_id, "ORD-1001");
  assert.equal(h.capi[0].eventSourceUrl, "https://sinzooffcial.com/order/success");
});

test('checkout, the thank-you page and the ads panel all use the one guard', () => {
  const checkout = fs.readFileSync('app/api/checkout/route.ts', 'utf8');
  assert.match(checkout, /req\.headers\.get\("x-forwarded-host"\) \|\| req\.headers\.get\("host"\)/);
  assert.match(checkout, /host: reqHost/);
  const page = fs.readFileSync('app/order/success/page.tsx', 'utf8');
  assert.match(page, /metaPixelBlockReason\(\{ host: h\.get\("x-forwarded-host"\) \|\| h\.get\("host"\), vercelEnv: process\.env\.VERCEL_ENV \}\)/);
  assert.match(page, /pixelBlocked=\{pixelBlocked\}/);
  const tracker = fs.readFileSync('app/order/success/tracker.tsx', 'utf8');
  // blocked host → the browser half is suppressed too, otherwise the pixel would fire the very
  // event the server just refused to send
  assert.match(tracker, /skipMeta: pixelBlocked \|\| !metaEventId/);
  const panel = fs.readFileSync('app/admin/(panel)/tracking/reconcile/page.tsx', 'utf8');
  assert.match(panel, /error: true/);
  assert.match(panel, /startsWith\("skipped:"\)/);
  assert.match(panel, /metaTestEventCode/);
  assert.match(panel, /TEST event/);
});
