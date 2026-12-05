// Ad content-mode tests: schema allow-list, legacy resolution (existing
// image ads render image_only so their designed artwork is never covered by
// overlay text), and the public JSON always carrying an explicit mode.
import test from 'node:test';
import assert from 'node:assert/strict';
import HomepageAd, {
  AD_CONTENT_MODES,
  resolveContentMode,
} from '../models/HomepageAd.js';

test('content modes are a fixed allow-list with a legacy empty value', () => {
  assert.deepEqual(AD_CONTENT_MODES, ['', 'image_only', 'image_with_overlay']);
});

test('schema accepts only known content modes', () => {
  const ok = new HomepageAd({ title: 'x', placement: 'hero_main', contentMode: 'image_only' });
  assert.equal(ok.validateSync()?.errors?.contentMode, undefined);
  const legacy = new HomepageAd({ title: 'x', placement: 'hero_main' });
  assert.equal(legacy.contentMode, '');
  assert.equal(legacy.validateSync()?.errors?.contentMode, undefined);
  const bad = new HomepageAd({ title: 'x', placement: 'hero_main', contentMode: 'popup' });
  assert.ok(bad.validateSync()?.errors?.contentMode);
});

test('legacy ads WITH an image resolve to image_only (no text duplication)', () => {
  assert.equal(
    resolveContentMode({ contentMode: '', desktopImage: 'https://cdn.example.com/a.webp' }),
    'image_only'
  );
  assert.equal(
    resolveContentMode({ contentMode: '', mobileImage: 'https://cdn.example.com/m.webp' }),
    'image_only'
  );
});

test('legacy ads WITHOUT an image keep their overlay text', () => {
  assert.equal(resolveContentMode({ contentMode: '' }), 'image_with_overlay');
  assert.equal(resolveContentMode({}), 'image_with_overlay');
});

test('an explicit stored mode always wins over the legacy heuristic', () => {
  assert.equal(
    resolveContentMode({ contentMode: 'image_with_overlay', desktopImage: 'https://x/y.webp' }),
    'image_with_overlay'
  );
  assert.equal(resolveContentMode({ contentMode: 'image_only' }), 'image_only');
});

test('toPublicJSON always exposes a resolved contentMode', () => {
  const withImage = new HomepageAd({
    title: 'إعلان بصورة',
    placement: 'hero_main',
    desktopImage: 'https://cdn.example.com/homepage/banners/x/1.webp',
    desktopImageKey: 'homepage/banners/x/1.webp',
  });
  const json = withImage.toPublicJSON();
  assert.equal(json.contentMode, 'image_only');
  assert.equal('desktopImageKey' in json, false);

  const textAd = new HomepageAd({ title: 'نصي', placement: 'mid_page' });
  assert.equal(textAd.toPublicJSON().contentMode, 'image_with_overlay');

  const explicit = new HomepageAd({
    title: 'صريح',
    placement: 'hero_main',
    desktopImage: 'https://cdn.example.com/homepage/banners/x/2.webp',
    contentMode: 'image_with_overlay',
  });
  assert.equal(explicit.toPublicJSON().contentMode, 'image_with_overlay');
});
