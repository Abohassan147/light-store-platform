// English-overlay behavior (lib/localize.js): flat response shape, per-field
// fallback to the Arabic base, and the two index-mapped special shapes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { localizeDoc, localizeDocs } from '../lib/localize.js';

const service = () => ({
  title: 'تصميم شعار',
  shortDescription: 'وصف مختصر',
  fullDescription: 'وصف كامل',
  priceAmount: 25,
  features: ['ميزة ١', 'ميزة ٢'],
  orderQuestions: [
    { label: 'اسم السيرفر', type: 'text', required: true, options: [] },
    { label: 'الخطة', type: 'select', required: false, options: ['أساسية', 'كاملة'] },
  ],
  en: {
    title: 'Logo design',
    shortDescription: '',
    fullDescription: 'Full english copy',
    features: [],
    orderQuestions: [
      { label: 'Server name', options: [] },
      { label: '', options: ['Basic', 'Full'] },
    ],
  },
});

test('ar locale returns the base fields and strips en', () => {
  const out = localizeDoc(service(), 'ar');
  assert.equal(out.title, 'تصميم شعار');
  assert.equal(out.en, undefined);
});

test('en locale overlays only NON-EMPTY english fields', () => {
  const out = localizeDoc(service(), 'en');
  assert.equal(out.title, 'Logo design');
  assert.equal(out.shortDescription, 'وصف مختصر'); // empty en → Arabic fallback
  assert.equal(out.fullDescription, 'Full english copy');
  assert.deepEqual(out.features, ['ميزة ١', 'ميزة ٢']); // empty array → fallback
  assert.equal(out.en, undefined);
  assert.equal(out.priceAmount, 25); // non-localizable fields untouched
});

test('orderQuestions overlay maps by index and keeps type/required authoritative', () => {
  const out = localizeDoc(service(), 'en');
  assert.equal(out.orderQuestions[0].label, 'Server name');
  assert.equal(out.orderQuestions[0].type, 'text');
  assert.equal(out.orderQuestions[0].required, true);
  // Empty en label → Arabic label; options translate only as a complete set
  assert.equal(out.orderQuestions[1].label, 'الخطة');
  assert.deepEqual(out.orderQuestions[1].options, ['Basic', 'Full']);
});

test('option lists with a length mismatch fall back whole (select values must stay valid)', () => {
  const doc = service();
  doc.en.orderQuestions[1].options = ['Only one'];
  const out = localizeDoc(doc, 'en');
  assert.deepEqual(out.orderQuestions[1].options, ['أساسية', 'كاملة']);
});

test('galleryAlts overlay maps by index onto gallery[].alt', () => {
  const doc = {
    title: 'مشروع',
    gallery: [
      { url: 'a.jpg', key: 'k1', alt: 'صورة أولى' },
      { url: 'b.jpg', key: 'k2', alt: 'صورة ثانية' },
    ],
    en: { title: 'Project', galleryAlts: ['First image', ''] },
  };
  const out = localizeDoc(doc, 'en');
  assert.equal(out.gallery[0].alt, 'First image');
  assert.equal(out.gallery[1].alt, 'صورة ثانية');
});

test('missing/absent en object is a no-op for en locale', () => {
  const out = localizeDoc({ title: 'عنوان' }, 'en');
  assert.equal(out.title, 'عنوان');
});

test('localizeDocs maps a list and tolerates empty input', () => {
  assert.deepEqual(localizeDocs(null, 'en'), []);
  const out = localizeDocs([service()], 'en');
  assert.equal(out[0].title, 'Logo design');
});
