const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const source = fs.readFileSync('app/products/[slug]/review-form.tsx', 'utf8');
const css = fs.readFileSync('app/globals.css', 'utf8');

test('review composer is a closed native disclosure with a minimal toggle', () => {
  assert.match(source, /<details className="review-compose">/);
  assert.match(source, /<summary className="review-compose-toggle">Write a review/);
  assert.doesNotMatch(source, /<details[^>]*\sopen(?:[\s=>])/);
  assert.match(css, /\.review-compose-toggle\s*\{[^}]*min-height:\s*44px/s);
  assert.match(css, /\.review-compose\[open\] \.review-compose-icon::after/);
  assert.match(css, /\.review-compose-toggle:focus-visible/);
});

test('review form and success message stay inside the disclosure', () => {
  const start = source.indexOf('<details className="review-compose">');
  const end = source.indexOf('</details>', start);
  const details = source.slice(start, end);
  assert.match(details, /<form className="review-form" onSubmit=\{submit\}>/);
  assert.match(details, /role="status"/);
  assert.match(details, /Submit Review/);
  assert.match(source, /fetch\("\/api\/reviews"/);
  assert.match(source, /fetch\("\/api\/reviews\/upload"/);
});

test('review section keeps the empty state compact without an empty swipe rail', () => {
  const page = fs.readFileSync('app/products/[slug]/page.tsx', 'utf8');
  assert.match(page, /p\.reviews\.length === 0 && <p className="reviews-empty"/);
  assert.match(page, /p\.reviews\.length > 0 && <div className="reviews-track">/);
  assert.match(css, /\.reviews\s*\{[^}]*padding:\s*22px 0 24px/s);
  assert.match(css, /\.reviews \.section-head\s*\{[^}]*margin-bottom:\s*12px/s);
  assert.match(css, /\.review-compose-toggle\s*\{[^}]*border-radius:\s*999px/s);
});
