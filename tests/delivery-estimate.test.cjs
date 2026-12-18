const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { loader } = require('./load-ts.cjs');
const { deliveryEstimates, delayUntilDhakaMidnight } = loader()('lib/delivery-estimate.ts');

test('uses the Dhaka calendar date rather than UTC, including at midnight', () => {
  assert.deepEqual(deliveryEstimates(new Date('2026-12-30T17:59:59Z')), {
    inside: 'Thursday, 31 December', outside: 'Friday, 1 January',
  });
  assert.deepEqual(deliveryEstimates(new Date('2026-12-30T18:00:00Z')), {
    inside: 'Friday, 1 January', outside: 'Saturday, 2 January',
  });
});

test('handles leap day and ordinary month and year boundaries', () => {
  assert.deepEqual(deliveryEstimates(new Date('2024-02-28T06:00:00Z')), {
    inside: 'Thursday, 29 February', outside: 'Friday, 1 March',
  });
  assert.deepEqual(deliveryEstimates(new Date('2025-02-28T06:00:00Z')), {
    inside: 'Saturday, 1 March', outside: 'Sunday, 2 March',
  });
  assert.deepEqual(deliveryEstimates(new Date('2025-12-31T06:00:00Z')), {
    inside: 'Thursday, 1 January', outside: 'Friday, 2 January',
  });
});

test('refresh delay targets the next Dhaka midnight', () => {
  assert.equal(delayUntilDhakaMidnight(new Date('2026-12-30T17:59:59.500Z')), 550);
  assert.equal(delayUntilDhakaMidnight(new Date('2026-12-30T18:00:00Z')), 86400050);
});

test('product page replaces old benefit cards with one responsive delivery section', () => {
  const page = fs.readFileSync('app/products/[slug]/client.tsx', 'utf8');
  const component = fs.readFileSync('components/estimated-delivery.tsx', 'utf8');
  const css = fs.readFileSync('app/globals.css', 'utf8');
  assert.ok(page.indexOf('<EstimatedDelivery />') > page.indexOf('Buy it now'));
  assert.doesNotMatch(page, /pdp-trust-card/);
  assert.match(component, /Inside Dhaka/); assert.match(component, /Outside Dhaka/);
  assert.match(component, /visibilitychange/); assert.match(component, /delayUntilDhakaMidnight/);
  assert.match(css, /\.pdp-delivery\s*\{[^}]*width:\s*100%/s);
});


test('only the calculated delivery dates are highlighted green', () => {
  const component = fs.readFileSync('components/estimated-delivery.tsx', 'utf8');
  const css = fs.readFileSync('app/globals.css', 'utf8');
  assert.match(component, /Get it by <strong>\{date\}<\/strong>/);
  assert.match(css, /\.pdp-delivery-copy strong \{[^}]*color:\s*#86d6a4/s);
});
