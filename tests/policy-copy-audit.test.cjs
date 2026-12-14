const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { loader } = require('./load-ts.cjs');
const { normalizeAnnouncementCopy } = loader()('lib/announcement-copy.ts');

test('legacy seed announcement is corrected while unrelated merchant text is preserved', () => {
  assert.equal(normalizeAnnouncementCopy('FREE DELIVERY · EASY 7-DAY RETURNS'), 'FREE DELIVERY · CHECK ON DELIVERY · EXCHANGE WITHIN 2 DAYS');
  assert.equal(normalizeAnnouncementCopy('New collection arrives tomorrow'), 'New collection arrives tomorrow');
  const header = fs.readFileSync('components/chrome.tsx','utf8');
  assert.match(header, /normalizeAnnouncementCopy\(text\)/);
  assert.match(header, /className="announce-track" aria-hidden="true"/);
  assert.match(header, /className="sr-only">\{displayText\}/);
  assert.doesNotMatch(fs.readFileSync('prisma/seed.js','utf8'), /EASY 7-DAY RETURNS/);
});

test('invoices do not promise obsolete returns or invent payment amounts', () => {
  const customer = fs.readFileSync('app/invoice/[code]/page.tsx','utf8');
  const admin = fs.readFileSync('app/admin/(panel)/orders/[id]/invoice/page.tsx','utf8');
  for (const invoice of [customer,admin]) {
    assert.doesNotMatch(invoice, /Returns accepted within 7 days/);
    assert.match(invoice, /return before the delivery agent leaves/);
    assert.match(invoice, /Exchange within 2 days, undamaged with original tags/);
  }
  assert.doesNotMatch(customer, /<span>Paid Amount<\/span><span>৳0<\/span>/);
  assert.doesNotMatch(customer, /Due Amount \(COD\)/);
  assert.match(customer, /\{order\.paymentStatus\}/);
});
