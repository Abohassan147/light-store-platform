// Regression guard: the local GoldSilver branding pack was removed — no
// source file may reference the old local assets again. The store logo is
// admin-managed through S3 (see logoSettings.test.js); Discord tickets are
// text-only embeds.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTicketEmbed } from '../lib/orderTickets.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');

const BANNED = [
  'LIGHT_STORE_Logo.gif',
  'LIGHT_STORE_Banner.gif',
  'LIGHT_STORE_Welcome.png',
  'LIGHT_STORE_Divider.gif',
  'LIGHT_STORE_Welcome.gif',
  '/branding/light-store/',
  'attachment://',
];

// Source dirs only — this test file itself (server/test) is excluded on purpose
const SCAN_DIRS = ['client/src', 'server/lib', 'server/routes', 'server/models'];
const SCAN_FILES = ['client/index.html'];

function* walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (/\.(jsx?|html|css)$/.test(entry.name)) yield full;
  }
}

test('no source file references the removed local branding assets', () => {
  const files = [
    ...SCAN_DIRS.flatMap((d) => [...walk(path.join(repoRoot, d))]),
    ...SCAN_FILES.map((f) => path.join(repoRoot, f)),
  ];
  assert.ok(files.length > 20, 'scan must actually cover the source tree');
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    for (const banned of BANNED) {
      assert.ok(
        !src.includes(banned),
        `${path.relative(repoRoot, file)} still references "${banned}"`
      );
    }
  }
});

test('orderTickets.js sends no local attachment (text embed only)', () => {
  const src = fs.readFileSync(path.resolve(here, '..', 'lib', 'orderTickets.js'), 'utf8');
  assert.ok(!src.includes('AttachmentBuilder'));
  assert.ok(!src.includes('attachment://'));
  assert.ok(!src.includes("from 'node:fs'"));
});

test('index.html keeps a LIGHT STORE brand title and no static og:image/twitter:image', () => {
  const html = fs.readFileSync(path.join(repoRoot, 'client', 'index.html'), 'utf8');
  // The exact title is now per-page (server-injected between the seo markers);
  // the static default must still be a LIGHT STORE brand title.
  assert.match(html, /<title>LIGHT STORE \|[^<]*<\/title>/);
  // Share images are resolved dynamically (logo / service image) — never a
  // static placeholder in the base template.
  assert.doesNotMatch(html, /og:image/);
  assert.doesNotMatch(html, /twitter:image/);
});

test('production build output contains no branding/light-store folder (when dist exists)', (t) => {
  const dist = path.join(repoRoot, 'client', 'dist');
  if (!fs.existsSync(dist)) return t.skip('client/dist not built');
  assert.equal(fs.existsSync(path.join(dist, 'branding', 'light-store')), false);
});

test('order number stays inside the ticket embed (channel name has none)', () => {
  const order = {
    orderNumber: 'LS-2026-000013',
    status: 'quote_requested',
    paymentStatus: 'not_required',
    amount: 0,
    currency: 'usd',
    answers: [],
    _id: '665f00000000000000000001',
  };
  const embed = buildTicketEmbed(order, { title: 'تجهيز سيرفر ديسكورد' });
  const json = JSON.stringify(embed.toJSON());
  assert.match(json, /LS-2026-000013/);
  assert.match(json, /تجهيز سيرفر ديسكورد/);
});
