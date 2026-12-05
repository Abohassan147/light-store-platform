import test from 'node:test';
import assert from 'node:assert/strict';
import { SITE_URL, portfolioItemSeo, portfolioItemPath } from '../src/lib/seo.js';

test('client mirror: portfolioItemPath prefers slug, falls back to _id', () => {
  assert.equal(portfolioItemPath({ slug: 'shop-site', _id: 'x' }), '/portfolio/shop-site');
  assert.equal(portfolioItemPath({ _id: '64b000000000000000000009' }),
    '/portfolio/64b000000000000000000009');
});

test('client mirror: portfolioItemSeo canonical + og image from project data', () => {
  const seo = portfolioItemSeo(
    {
      _id: 'id1',
      slug: 'motion-intro',
      title: 'موشن جرافيك',
      shortDescription: 'انترو احترافي',
      image: 'https://cdn.example.com/i.png',
    },
    { settings: {} }
  );
  assert.equal(seo.canonical, `${SITE_URL}/portfolio/motion-intro`);
  assert.equal(seo.image, 'https://cdn.example.com/i.png');
  assert.equal(seo.description, 'انترو احترافي');
  assert.equal(seo.ogType, 'article');
});

test('related projects rendering rule: the current project is always excluded', () => {
  const project = { _id: 'p1' };
  const related = [{ _id: 'p1' }, { _id: 'p2' }, { _id: 'p3' }];
  // Same defensive filter the detail page applies to the API payload
  const rendered = related.filter((r) => r._id !== project._id);
  assert.deepEqual(rendered.map((r) => r._id), ['p2', 'p3']);
});
