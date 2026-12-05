import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SITE_URL,
  canonical,
  normalizePath,
  absoluteUrl,
  stripHtml,
  truncate,
  stripTrackingQuery,
  serviceSchema,
  categorySchema,
  breadcrumbSchema,
  organizationSchema,
  serviceSeo,
  homeSeo,
  noindexSeo,
  notFoundSeo,
  renderHeadTags,
} from '../lib/seo.js';
import { injectSeo, robotsTxt } from '../lib/seoRender.js';

test('canonical always uses the apex, drops query and trailing slash', () => {
  assert.equal(canonical('/'), 'https://lightbuy.cloud/');
  assert.equal(canonical('/services/'), 'https://lightbuy.cloud/services');
  assert.equal(canonical('/services/test?utm_source=x#frag'), 'https://lightbuy.cloud/services/test');
  assert.equal(canonical('//services///test//'), 'https://lightbuy.cloud/services/test');
  assert.ok(!canonical('/services/test').includes('www.'));
});

test('normalizePath keeps root as /', () => {
  assert.equal(normalizePath('/'), '/');
  assert.equal(normalizePath(''), '/');
  assert.equal(normalizePath('/a/b/'), '/a/b');
});

test('absoluteUrl passes through http(s), prefixes site-relative', () => {
  assert.equal(absoluteUrl('https://cdn.example.com/a.png'), 'https://cdn.example.com/a.png');
  assert.equal(absoluteUrl('/img/a.png'), `${SITE_URL}/img/a.png`);
  assert.equal(absoluteUrl(''), '');
});

test('stripHtml + truncate produce clean, word-safe meta text', () => {
  assert.equal(stripHtml('<p>hello&nbsp;<b>world</b></p>'), 'hello world');
  const long = 'كلمة '.repeat(60);
  const t = truncate(long, 40);
  assert.ok(t.length <= 41);
  assert.ok(t.endsWith('…'));
  assert.equal(truncate('short', 40), 'short');
});

test('stripTrackingQuery removes utm/ref but keeps real params', () => {
  assert.equal(stripTrackingQuery('?utm_source=a&category=fivem&ref=x'), '?category=fivem');
  assert.equal(stripTrackingQuery('?utm_source=a'), '');
  assert.equal(stripTrackingQuery(''), '');
});

test('fixed-price service → Product + Offer with real numbers only', () => {
  const svc = {
    title: 'خدمة',
    slug: 'svc',
    shortDescription: 'وصف',
    priceType: 'fixed',
    displayFinalPrice: 10,
    currency: 'usd',
    available: true,
    category: { name: 'FiveM', slug: 'fivem' },
  };
  const schema = serviceSchema(svc);
  assert.equal(schema['@type'], 'Product');
  assert.equal(schema.offers.price, 10);
  assert.equal(schema.offers.priceCurrency, 'USD');
  assert.equal(schema.offers.availability, 'https://schema.org/InStock');
});

test('quote service → Service schema, never invents a price', () => {
  const svc = {
    title: 'خدمة',
    slug: 'svc',
    shortDescription: 'وصف',
    priceType: 'quote',
    displayFinalPrice: null,
    available: true,
  };
  const schema = serviceSchema(svc);
  assert.equal(schema['@type'], 'Service');
  assert.equal(schema.offers, undefined);
});

test('starts_from service → Service with a minPrice offer', () => {
  const svc = {
    title: 'خدمة',
    slug: 'svc',
    shortDescription: 'وصف',
    priceType: 'starts_from',
    displayFinalPrice: 15,
    currency: 'usd',
    available: true,
  };
  const schema = serviceSchema(svc);
  assert.equal(schema['@type'], 'Service');
  assert.equal(schema.offers.priceSpecification.minPrice, 15);
});

test('breadcrumb positions and absolute items', () => {
  const b = breadcrumbSchema([{ name: 'الرئيسية', path: '/' }, { name: 'خدمة' }]);
  assert.equal(b.itemListElement[0].position, 1);
  assert.equal(b.itemListElement[0].item, 'https://lightbuy.cloud/');
  assert.equal(b.itemListElement[1].item, undefined);
});

test('organization sameAs only keeps real social URLs', () => {
  const org = organizationSchema({
    settings: {
      socialLinks: { discord: 'https://discord.gg/x', instagram: '', twitter: 'notaurl' },
      supportEmail: 'help@example.com',
    },
  });
  assert.deepEqual(org.sameAs, ['https://discord.gg/x']);
  assert.equal(org.contactPoint.email, 'help@example.com');
});

test('renderHeadTags emits canonical, robots, OG and escaped JSON-LD', () => {
  const html = renderHeadTags(serviceSeo({
    title: 'X</script>', slug: 'svc', shortDescription: 'd', priceType: 'quote',
    category: { name: 'C', slug: 'c' },
  }));
  assert.ok(html.includes('rel="canonical" href="https://lightbuy.cloud/services/svc"'));
  assert.ok(html.includes('name="robots" content="index, follow"'));
  assert.ok(html.includes('property="og:title"'));
  assert.ok(html.includes('application/ld+json'));
  // No raw </script> can break out of the JSON-LD block
  assert.ok(!html.includes('X</script>') || html.includes('\\u003c'));
});

test('noindex + notFound descriptors are excluded from the index', () => {
  assert.equal(noindexSeo('/admin').robots, 'noindex, nofollow');
  assert.equal(notFoundSeo('/x').robots, 'noindex, follow');
});

test('home descriptor carries WebSite + Organization graph', () => {
  const seo = homeSeo({ settings: { logoGifUrl: 'https://cdn/x.png' } });
  const types = seo.jsonLd.map((n) => n['@type']);
  assert.ok(types.includes('Organization'));
  assert.ok(types.includes('WebSite'));
});

test('categorySchema lists its services as an ItemList', () => {
  const schema = categorySchema(
    { name: 'FiveM', slug: 'fivem' },
    [{ title: 'A', slug: 'a' }, { title: 'B', slug: 'b' }]
  );
  assert.equal(schema.mainEntity.numberOfItems, 2);
  assert.equal(schema.mainEntity.itemListElement[0].url, 'https://lightbuy.cloud/services/a');
});

test('injectSeo replaces the marked block, no duplicate titles', () => {
  const template =
    '<head><!--seo-start--><title>OLD</title><!--seo-end--></head>';
  const out = injectSeo(template, homeSeo({ settings: {} }));
  const titleCount = (out.match(/<title>/g) || []).length;
  assert.equal(titleCount, 1);
  assert.ok(!out.includes('OLD'));
  assert.ok(out.includes('rel="canonical"'));
});

test('robots.txt blocks private areas and links the sitemap', () => {
  const txt = robotsTxt();
  assert.ok(txt.includes('Disallow: /admin'));
  assert.ok(txt.includes('Disallow: /checkout'));
  assert.ok(txt.includes('Disallow: /cart'));
  assert.ok(txt.includes(`Sitemap: ${SITE_URL}/sitemap.xml`));
});
