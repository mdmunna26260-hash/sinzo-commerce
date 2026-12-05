const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {loader} = require('./load-ts.cjs');
const read = p => fs.readFileSync(p, 'utf8');

test('legacy disabled COD cannot suppress public settings', () => {
  const {publicSettings} = loader({'next/cache': {unstable_cache: f => f, revalidateTag: () => {}}, './db': {db: {}}})('lib/settings.ts');
  assert.equal(publicSettings({checkout:{codEnabled:false}}).checkout.codEnabled, true);
  assert.doesNotMatch(read('app/api/checkout/route.ts'), /codEnabled\s*===\s*false/);
  assert.doesNotMatch(read('app/api/admin/abandoned/[id]/convert/route.ts'), /codEnabled\s*===\s*false/);
  assert.match(read('app/api/admin/settings/route.ts'), /merged\.codEnabled = true/);
});

test('return terms are aligned without unsupported mail-return structured data', () => {
  const returns = read('app/returns/page.tsx');
  assert.match(returns, /before the agent leaves/i); assert.match(returns, /within 2 days/);
  assert.match(returns, /undamaged/); assert.match(returns, /original tags/);
  assert.doesNotMatch(read('app/cart/page.tsx'), /7-day returns/);
  assert.doesNotMatch(read('app/products/[slug]/page.tsx'), /merchantReturnDays:|ReturnByMail|FreeReturn/);
});

test('variant filtering adjusts the displayed product count', () => {
  const src = read('app/products/page.tsx');
  assert.match(src, /count=\{sp\.size \|\| sp\.color \? products\.length : totalMatching\}/);
  assert.ok(src.indexOf('products = products.filter') < src.indexOf('<ShopLayout count='));
});

test('TikTok pixel host is allowed under enforced CSP', () => {
  const src = read('next.config.mjs');
  assert.match(src, /script-src[^\n]*https:\/\/analytics\.tiktok\.com/);
  assert.match(src, /connect-src[^\n]*https:\/\/analytics\.tiktok\.com/);
});
