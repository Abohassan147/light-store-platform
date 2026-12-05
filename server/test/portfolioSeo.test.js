import test from 'node:test';
import assert from 'node:assert/strict';
import { SITE_URL, portfolioItemSeo, portfolioItemPath, renderHeadTags } from '../lib/seo.js';
import { slugifyTitle } from '../models/PortfolioItem.js';

test('slugifyTitle keeps Arabic + latin words, collapses the rest into dashes', () => {
  assert.equal(slugifyTitle('بوت ديسكورد احترافي'), 'بوت-ديسكورد-احترافي');
  assert.equal(slugifyTitle('My Store — v2.0!'), 'my-store-v2-0');
  assert.equal(slugifyTitle('   '), '');
  assert.ok(slugifyTitle('x'.repeat(200)).length <= 80);
});

test('portfolioItemPath prefers slug, falls back to _id for legacy records', () => {
  assert.equal(portfolioItemPath({ slug: 'my-bot', _id: 'abc' }), '/portfolio/my-bot');
  assert.equal(portfolioItemPath({ slug: '', _id: '64b000000000000000000001' }),
    '/portfolio/64b000000000000000000001');
});

test('portfolioItemSeo builds canonical, description and og image from project data', () => {
  const item = {
    _id: '64b000000000000000000001',
    slug: 'discord-bot',
    title: 'بوت ديسكورد',
    shortDescription: 'بوت إدارة متكامل لسيرفرات ديسكورد',
    image: '/uploads/p.png',
    category: 'بوتات',
    projectDate: '2026-03-01T00:00:00.000Z',
  };
  const seo = portfolioItemSeo(item, { settings: {} });
  assert.equal(seo.canonical, `${SITE_URL}/portfolio/discord-bot`);
  assert.ok(seo.title.includes('بوت ديسكورد'));
  assert.equal(seo.description, 'بوت إدارة متكامل لسيرفرات ديسكورد');
  assert.equal(seo.image, `${SITE_URL}/uploads/p.png`);
  assert.equal(seo.ogType, 'article');
  const work = seo.jsonLd.find((s) => s['@type'] === 'CreativeWork');
  assert.equal(work.genre, 'بوتات');
  assert.equal(work.dateCreated, '2026-03-01');
  // Legacy record: no slug/short description → id path + old description
  const legacy = portfolioItemSeo(
    { _id: '64b000000000000000000002', title: 'قديم', description: 'وصف قديم' },
    { settings: {} }
  );
  assert.equal(legacy.canonical, `${SITE_URL}/portfolio/64b000000000000000000002`);
  assert.equal(legacy.description, 'وصف قديم');
  // Renders into head tags without crashing
  assert.ok(renderHeadTags(seo).includes('rel="canonical"'));
});
