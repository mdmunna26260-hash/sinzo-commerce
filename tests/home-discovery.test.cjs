const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader } = require('./load-ts.cjs');
const load = loader();
const { MAX_HERO_SLIDES, sanitizeHeroSlides, buildHomeHeroSlides } = load('lib/home-hero.ts');
const { mergeHomeSections } = load('lib/home-sections.ts');

const slide = (id, patch = {}) => ({ id, title: `Slide ${id}`, image: `/uploads/${id}.jpg`, href: '/products', enabled: true, ...patch });

test('hero settings are bounded, use internal CTAs and reject unsafe image schemes', () => {
  const many = Array.from({ length: 8 }, (_, index) => slide(String(index + 1)));
  assert.equal(sanitizeHeroSlides(many).length, MAX_HERO_SLIDES);
  const cleaned = sanitizeHeroSlides([slide('safe', { href: 'https://attacker.example/phish', mobileImage: 'javascript:alert(1)' })]);
  assert.equal(cleaned[0].href, '/products');
  assert.equal(cleaned[0].mobileImage, '');
  assert.deepEqual(sanitizeHeroSlides([slide('bad', { image: 'javascript:alert(1)' })]), []);
});

test('manual hero slides win over automatic catalogue content', () => {
  const result = buildHomeHeroSlides({ heroSlides: [slide('manual')] }, [
    { id: 10, title: 'Catalogue piece', slug: 'catalogue-piece', image: '/uploads/product.jpg' },
  ]);
  assert.deepEqual(result.map((item) => item.id), ['manual']);
});

test('hybrid fallback preserves the legacy hero and fills from real featured products', () => {
  const result = buildHomeHeroSlides({
    heroImage: '/uploads/hero.jpg', heroTitle: 'Legacy headline', heroCta: 'Explore',
  }, [
    { id: 10, title: 'First piece', slug: 'first-piece', image: '/uploads/first.jpg', categoryName: 'Shirts' },
    { id: 11, title: 'Duplicate image', slug: 'duplicate', image: '/uploads/first.jpg' },
    { id: 12, title: 'Second piece', slug: 'second-piece', image: '/uploads/second.jpg' },
  ]);
  assert.deepEqual(result.map((item) => item.id), ['legacy-hero', 'catalog-10', 'catalog-12']);
  assert.equal(result[1].href, '/products/first-piece');
  assert.equal(result[1].eyebrow, 'Shirts');
});

test('legacy layout receives requested order once without losing visibility or other sections', () => {
  const old = ['hero', 'values', 'featured', 'categories', 'promo', 'bestsellers', 'testimonials']
    .map((id) => ({ id, enabled: id !== 'featured' }));
  const result = mergeHomeSections(old);
  const ids = result.map((section) => section.id);
  assert.deepEqual(ids.slice(0, 8), ['hero', 'category-pills', 'featured-drops', 'featured', 'featured-pants', 'categories', 'discounts', 'testimonials']);
  assert.equal(result.find((x) => x.id === 'featured').enabled, false);
  assert.ok(ids.includes('values') && ids.includes('promo') && ids.includes('bestsellers'));
  assert.ok(!ids.includes('quicklinks'));
  assert.ok(ids.indexOf('recently') > ids.indexOf('limited'));
});

test('homepage hero advances every four seconds', () => {
  const fs = require('node:fs');
  const page = fs.readFileSync('app/page.tsx', 'utf8');
  assert.match(page, /<HeroCarousel\b[^>]*intervalMs=\{4000\}/);
});


test('default order includes the pants shelf and later merchant reordering is preserved', () => {
  const primary = ['hero', 'category-pills', 'featured-drops', 'featured', 'featured-pants', 'categories', 'discounts', 'testimonials'];
  assert.deepEqual(mergeHomeSections([]).slice(0, 8).map((x) => x.id), primary);
  // Featured Drops is off by default; the category pills are on.
  assert.equal(mergeHomeSections([]).find((x) => x.id === 'featured-drops').enabled, false);
  assert.equal(mergeHomeSections([]).find((x) => x.id === 'category-pills').enabled, true);
  const custom = [{ id: 'bestsellers', enabled: false }, { id: 'featured-pants', enabled: false }, { id: 'hero', enabled: true }, { id: 'featured', enabled: true }];
  const result = mergeHomeSections(custom);
  assert.deepEqual(result.filter((x) => custom.some((y) => y.id === x.id)), custom);
});

test('pants shelf uses a selected collection and has an admin collection picker', () => {
  const fs = require('node:fs');
  const page = fs.readFileSync('app/page.tsx', 'utf8');
  const settings = fs.readFileSync('app/admin/(panel)/settings/client.tsx', 'utf8');
  assert.match(page, /pantsSlug \? db\.collection\.findUnique/);
  assert.match(page, /"featured-pants": cp\(pantsCol\)/);
  assert.match(page, /pantsCol && pantsShelf\.length/);
  assert.match(page, /encodeURIComponent\(pantsSlug\)/);
  assert.match(settings, /id="pants-collection"/);
  assert.match(settings, /pantsCollection: e\.target\.value/);
  assert.match(settings, /admin\/catalog#collections/);
  assert.match(fs.readFileSync('app/admin/(panel)/catalog/client.tsx', 'utf8'), /id="collections"/);
});

test('homepage has one category navigation: the Shop by Category section (no duplicate pill row)', () => {
  const page = require('node:fs').readFileSync('app/page.tsx', 'utf8');
  assert.doesNotMatch(page, /home-category-shortcuts/);
  assert.match(page, /categories: \(\n\s*<section className="section container" id="shop-categories"/);
  assert.match(page, /Head no="04" eyebrow="Browse" title="Shop by Category"/);
});

test('mobile category carousel does not auto-advance', () => {
  const page = require('node:fs').readFileSync('app/page.tsx', 'utf8');
  assert.doesNotMatch(page, /<Carousel[^>]*autoMs=/);
});

test('every hero slide shows one fixed Shop All Products button (no second button)', () => {
  const hero = require('node:fs').readFileSync('components/home/hero-carousel.tsx', 'utf8');
  assert.match(hero, /href="\/products" prefetch tabIndex=\{active \? undefined : -1\}>Shop All Products<\/Link>/);
  assert.doesNotMatch(hero, /cta2|slide\.cta/);
});

test('carousel hero heights are defined in one place (desktop base + one phone block)', () => {
  const css = require('node:fs').readFileSync('app/globals.css', 'utf8');
  const heightRules = css.match(/hero-carousel \.hero-media[^{}]*\{[^{}]*height: [^;]+;/g) || [];
  // base (desktop), ≤899 tier, ≤700 tier: nothing else may size the carousel
  assert.equal(heightRules.length, 3, heightRules.join('\n'));
  assert.doesNotMatch(css, /\.home-main \.hero-carousel \.hero-media/);
});

test('desktop product shelves are multi-column rows, phones stay 2 columns', () => {
  const css = require('node:fs').readFileSync('app/globals.css', 'utf8');
  const finalBlock = css.slice(css.lastIndexOf('Home product shelves: ONE definition'));
  assert.match(finalBlock, /@media \(min-width: 900px\) \{[\s\S]*display: flex;[\s\S]*flex-wrap: wrap;/);
  assert.match(finalBlock, /@media \(min-width: 1100px\) \{[\s\S]*flex-basis: calc\(25% - 15px\)/);
  assert.doesNotMatch(css, /\.home-main \.shelf-grid\.shelf-reveal-grid \{ display: grid; grid-template-columns: repeat\(3/);
  assert.match(finalBlock.split('@media (min-width: 900px)')[0], /grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
});

test('customer reviews use the shared peek wheel (same motion and controls as Featured Drops)', () => {
  const fs = require('node:fs');
  const page = fs.readFileSync('app/page.tsx', 'utf8');
  const wheel = fs.readFileSync('components/home/peek-wheel.tsx', 'utf8');
  const drops = fs.readFileSync('components/home/featured-drops.tsx', 'utf8');
  const reviews = fs.readFileSync('components/home/review-wheel.tsx', 'utf8');
  assert.match(page, /<ReviewWheel reviews=\{reviews\} \/>/);
  assert.doesNotMatch(page, /qmarquee|makeReviewLoop/);
  assert.match(drops, /<PeekWheel\b/);
  assert.match(reviews, /<PeekWheel\b/);
  assert.match(wheel, /export default function PeekWheel/);
  assert.equal((wheel.match(/useLayoutEffect\(/g) || []).length, 1);
});

test('PC product and card images request a higher rung than the layout width alone', () => {
  const fs = require('node:fs');
  const src = fs.readFileSync('components/img-src.ts', 'utf8');
  assert.match(src, /export const PC_IMAGE_BOOST = 1\.5;/);
  assert.match(src, /\/ 3 \* \$\{PC_IMAGE_BOOST\}/);
  assert.match(src, /\/ 5 \* \$\{PC_IMAGE_BOOST\}/);
  assert.match(src, /export const CARD_WIDTHS = \[200, 300, 400, 600, 800, 1000, 1200\];/);
  assert.match(src, /calc\(\(52vw - 120px\) \* 1\.3\)/);
  // phones keep the exact layout width
  assert.match(src, /\(max-width: 899px\) calc\(50vw - 22px\)/);
});
