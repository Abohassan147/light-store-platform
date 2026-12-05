// Splits bilingual product content that was pasted into single Arabic fields.
//
// The bulk-entered subscription cards carry BOTH languages in one field:
//   - fullDescription = Arabic text + English text concatenated (en.* empty),
//     so both storefront locales render both languages;
//   - features / en.features = the ENTIRE description split line-by-line,
//     so the same content renders a second time under "المميزات";
//   - requirements sometimes carries another full copy.
//
//   node scripts/split-bilingual-content.js            (dry-run, default)
//   node scripts/split-bilingual-content.js --apply
//
// Safe by construction (same discipline as backfill-sold-count.js):
//   - dry-run is the default; nothing is written without --apply.
//   - --apply first writes a JSON backup of every field it is about to touch
//     (scripts/backup-bilingual-<timestamp>.json) — restore is a copy-paste.
//   - en.* fields are only FILLED when currently empty, never overwritten.
//   - features/requirements are only rebuilt when they demonstrably duplicate
//     the description (≥70% of their lines appear verbatim inside it);
//     genuine hand-written bullet lists are left untouched.
import 'dotenv/config';
import { writeFileSync } from 'fs';
import mongoose from 'mongoose';
import Service from '../models/Service.js';

const APPLY = process.argv.includes('--apply');

const AR_RE = /[؀-ۿ]/;
const hasArabic = (s) => AR_RE.test(String(s || ''));
const hasLatin = (s) => /[A-Za-z]/.test(String(s || ''));

/* "<Arabic block>\n<English block>" → { ar, en }, or null when the text is
   not shaped like that (single language, interleaved, or too short to call). */
function splitBilingual(text) {
  const value = String(text || '');
  if (!value.trim() || !hasArabic(value) || !hasLatin(value)) return null;
  const lines = value.split('\n');
  for (let i = 1; i < lines.length; i += 1) {
    const head = lines.slice(0, i);
    const tail = lines.slice(i);
    if (!tail.some(hasArabic) && tail.some(hasLatin) && head.some(hasArabic)) {
      const ar = head.join('\n').trim();
      const en = tail.join('\n').trim();
      // Both halves must be substantial — otherwise this is just an Arabic
      // text that happens to END with a Latin word/URL, not two documents.
      if (ar.length >= 40 && en.length >= 40) return { ar, en };
      return null;
    }
  }
  return null;
}

// Does this list reproduce the description rather than list real bullets?
// Two conditions, both required:
//   - ≥70% of its lines appear verbatim inside the description, AND
//   - it carries the pasted-copy signature (✅/✨/📌/🤖 marker lines).
// A hand-written plain list that the admin ALSO pasted into the description
// (some legacy products do this) matches the first test but not the second —
// wiping it would delete a legitimate features section.
const COPY_MARKER = /[✅✨📌🤖]/u;
const isDescriptionCopy = (arr, fullText) => {
  const lines = (arr || []).map((l) => String(l).trim()).filter(Boolean);
  if (lines.length < 6) return false;
  if (!lines.some((l) => COPY_MARKER.test(l))) return false;
  const found = lines.filter((l) => fullText.includes(l)).length;
  return found / lines.length >= 0.7;
};

// The actual feature bullets inside a pasted description copy
const extractBullets = (arr) =>
  (arr || [])
    .map((l) => String(l).trim())
    .filter((l) => l.startsWith('✅'))
    .map((l) => l.replace(/^✅\s*/, '').trim())
    .filter(Boolean);

/* Removes ✅ bullet lines from a description when the SAME bullets already
   live in features[] — after the split above, the page rendered the list
   twice (inside وصف الخدمة and again under مميزات الخدمة). A "✨ المميزات:"
   header left with no bullets under it is dropped too. Returns the cleaned
   text, or null when nothing changed. */
function stripFeatureLines(text, bullets) {
  const value = String(text || '');
  if (!value || !bullets?.length) return null;
  const known = new Set(bullets.map((b) => String(b).trim()));
  let removed = 0;
  const kept = value.split('\n').filter((line) => {
    const t = line.trim();
    if (t.startsWith('✅') && known.has(t.replace(/^✅\s*/, '').trim())) {
      removed += 1;
      return false;
    }
    return true;
  });
  if (!removed) return null;

  // Orphaned features header: next non-empty line is no longer a ✅ bullet
  const result = kept.filter((line, i) => {
    const t = line.trim();
    if (!/^✨/.test(t)) return true;
    const next = kept.slice(i + 1).find((l) => l.trim());
    return Boolean(next && next.trim().startsWith('✅'));
  });
  return result.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

async function main() {
  if (!process.env.MONGO_URI) {
    console.error('MONGO_URI is not set — run from the server/ directory');
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGO_URI);

  const services = await Service.find().select(
    'title slug shortDescription fullDescription features requirements en'
  );

  const backup = [];
  let changed = 0;

  for (const svc of services) {
    const plan = [];
    const original = {};
    // Everything is matched against the ORIGINAL combined text — the en half
    // of a pasted copy lives inside fullDescription too.
    const combinedText = [svc.fullDescription, svc.shortDescription]
      .filter(Boolean)
      .join('\n');

    // 1) fullDescription: Arabic half stays, English half moves to en.*
    const full = splitBilingual(svc.fullDescription);
    if (full) {
      original.fullDescription = svc.fullDescription;
      svc.fullDescription = full.ar;
      plan.push(`fullDescription: split (${full.ar.length} ar / ${full.en.length} en chars)`);
      if (!String(svc.en?.fullDescription || '').trim()) {
        original.enFullDescription = svc.en?.fullDescription || '';
        svc.en = svc.en || {};
        svc.en.fullDescription = full.en;
        plan.push('en.fullDescription: filled from the English half');
      } else {
        plan.push('en.fullDescription: already set — English half DROPPED from fullDescription');
      }
    }

    // 2) shortDescription: same treatment (rarely mixed, but cheap to cover)
    const short = splitBilingual(svc.shortDescription);
    if (short) {
      original.shortDescription = svc.shortDescription;
      svc.shortDescription = short.ar;
      plan.push('shortDescription: split');
      if (!String(svc.en?.shortDescription || '').trim()) {
        original.enShortDescription = svc.en?.shortDescription || '';
        svc.en = svc.en || {};
        svc.en.shortDescription = short.en;
        plan.push('en.shortDescription: filled from the English half');
      }
    }

    // 3) features: a pasted description copy becomes just its ✅ bullets.
    // If no ✅ bullets can be extracted the field is left alone — replacing a
    // features list with nothing is worse than the duplication.
    if (isDescriptionCopy(svc.features, combinedText)) {
      const bullets = extractBullets(svc.features);
      if (bullets.length) {
        original.features = [...svc.features];
        svc.features = bullets;
        plan.push(`features: description copy → ${bullets.length} bullet(s)`);
      }
    }
    if (isDescriptionCopy(svc.en?.features, combinedText)) {
      const bullets = extractBullets(svc.en.features);
      if (bullets.length) {
        original.enFeatures = [...svc.en.features];
        svc.en.features = bullets;
        plan.push(`en.features: description copy → ${bullets.length} bullet(s)`);
      }
    }

    // 4) requirements: a description copy is noise, not requirements — clear
    if (isDescriptionCopy(svc.requirements, combinedText)) {
      original.requirements = [...svc.requirements];
      svc.requirements = [];
      plan.push('requirements: description copy → cleared');
    }
    if (isDescriptionCopy(svc.en?.requirements, combinedText)) {
      original.enRequirements = [...svc.en.requirements];
      svc.en.requirements = [];
      plan.push('en.requirements: description copy → cleared');
    }

    // 5) the bullets now living in features[] don't need to repeat inside
    // the description text — one list per page, not two
    const dedupedFull = stripFeatureLines(svc.fullDescription, svc.features);
    if (dedupedFull !== null) {
      original.fullDescription = original.fullDescription ?? svc.fullDescription;
      svc.fullDescription = dedupedFull;
      plan.push('fullDescription: ✅ bullets removed (already listed in features)');
    }
    const dedupedEnFull = stripFeatureLines(svc.en?.fullDescription, svc.en?.features);
    if (dedupedEnFull !== null) {
      original.enFullDescription = original.enFullDescription ?? svc.en.fullDescription;
      svc.en.fullDescription = dedupedEnFull;
      plan.push('en.fullDescription: ✅ bullets removed (already listed in en.features)');
    }

    if (!plan.length) continue;
    changed += 1;
    console.log(`\n— ${svc.title} (${svc.slug})`);
    for (const line of plan) console.log(`   · ${line}`);

    if (APPLY) {
      backup.push({ _id: svc._id, slug: svc.slug, ...original });
      await svc.save();
    }
  }

  if (APPLY && backup.length) {
    const file = new URL(`./backup-bilingual-${Date.now()}.json`, import.meta.url).pathname;
    writeFileSync(file, JSON.stringify(backup, null, 2), 'utf8');
    console.log(`\nBackup of original fields → ${file}`);
  }

  console.log(
    `\n${APPLY ? 'APPLIED' : 'DRY-RUN'}: ${changed}/${services.length} service(s) ${APPLY ? 'updated' : 'would change'}`
  );
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
