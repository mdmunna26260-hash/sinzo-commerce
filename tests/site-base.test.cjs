/* Every URL the shop publishes — canonical tags, og:url, JSON-LD, feed.xml, the sitemap and
   the `Sitemap:` line in robots.txt — is built from one origin. That origin used to be
   duplicated in fifteen files with `https://sinzooffcial.com` as the fallback, except
   app/sitemap.ts and app/robots.ts, which fell back to `http://localhost:3000`. A deploy
   where NEXT_PUBLIC_SITE_URL was unset (or blank, which the platform happily stores) then
   told Google that the sitemap lives on localhost — the whole catalogue drops out of search
   while the pages themselves look perfect in a browser.

   siteBase() is the single source now; these tests pin the four inputs that occur in
   practice: unset, blank, a trailing slash, and a bare host without a scheme.
*/
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader } = require('./load-ts.cjs');

/* The loader hands each module its own `process` whose only property is `env`, so a fresh
   load is a fresh environment — no cross-test bleed on the real process.env. */
const base = (env) => loader({}, { NODE_ENV: 'test', ...env })('lib/seo.ts').siteBase();

test('falls back to the real domain, never localhost', () => {
  assert.equal(base({}), 'https://sinzooffcial.com');
  // a blank value is "not configured", not an origin
  assert.equal(base({ NEXT_PUBLIC_SITE_URL: '' }), 'https://sinzooffcial.com');
  assert.equal(base({ NEXT_PUBLIC_SITE_URL: '   ' }), 'https://sinzooffcial.com');
  for (const env of [{}, { NEXT_PUBLIC_SITE_URL: '' }, { NEXT_PUBLIC_SITE_URL: '  ' }]) {
    assert.ok(!/localhost/i.test(base(env)), 'a published URL must never contain localhost');
  }
});

test('keeps a configured origin and strips trailing slashes', () => {
  assert.equal(base({ NEXT_PUBLIC_SITE_URL: 'https://sinzo.example.com' }), 'https://sinzo.example.com');
  assert.equal(base({ NEXT_PUBLIC_SITE_URL: 'https://sinzo.example.com/' }), 'https://sinzo.example.com');
  assert.equal(base({ NEXT_PUBLIC_SITE_URL: 'https://sinzo.example.com///' }), 'https://sinzo.example.com');
  assert.equal(base({ NEXT_PUBLIC_SITE_URL: 'https://sinzo.example.com/shop/' }), 'https://sinzo.example.com/shop');
});

test('a scheme-less value still becomes an absolute URL', () => {
  // pasted from a dashboard field: "sinzooffcial.com" → "sinzooffcial.com/sitemap.xml" would
  // be a relative URL in robots.txt, which Google ignores.
  assert.equal(base({ NEXT_PUBLIC_SITE_URL: 'sinzooffcial.com' }), 'https://sinzooffcial.com');
  assert.equal(base({ NEXT_PUBLIC_SITE_URL: 'http://10.0.0.5:3000' }), 'http://10.0.0.5:3000');
});
