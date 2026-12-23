const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const page = fs.readFileSync('app/admin/(panel)/dashboard/page.tsx', 'utf8');
const css = fs.readFileSync('app/admin/admin.css', 'utf8');

test('dashboard makes metric scope explicit without changing order selection', () => {
  assert.match(page, /created today · all statuses/);
  assert.match(page, /exclude cancelled orders but include unpaid and returned orders/);
  assert.match(page, /Today and daily chart use Asia\/Dhaka time/);
  assert.match(page, /rolling 7 days/);
  assert.match(page, /All-time sales ÷ all orders, including cancelled/);
  assert.match(page, /const valid = \{ status: \{ notIn: \["CANCELLED"\] \} \}/);
  assert.match(page, /No previous value/);
  assert.doesNotMatch(page, /\+100%/);
});

test('recent orders are prominent, retain links and expose mobile labels', () => {
  assert.ok(page.indexOf('className="acard dashboard-recent"') < page.indexOf('className="adm-split adm-split-dash"'));
  for (const label of ['Order', 'Customer', 'Items', 'Total', 'Status', 'Risk', 'Action']) assert.ok(page.includes(`data-label="${label}"`));
  assert.match(page, /href=\{tk\("\/admin\/orders\/" \+ o.id\)\}/);
  assert.match(css, /dashboard-orders-table td\[data-label\]::before/);
});

test('chart includes an accessible daily breakdown and top product scope', () => {
  assert.match(page, /View daily totals/);
  assert.match(page, /Daily order totals for the last 14 days/);
  assert.match(page, /All orders · all-time/);
});
