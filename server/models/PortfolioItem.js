import mongoose from 'mongoose';

/* Gallery entry: public URL + S3 key (key empty for external URLs), with an
   optional alt text. Keys never leave the server (stripped in public routes). */
const gallerySchema = new mongoose.Schema(
  {
    url: { type: String, required: true },
    key: { type: String, default: '' },
    alt: { type: String, default: '', trim: true },
  },
  { _id: false }
);

const portfolioItemSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    // Public detail-page identifier. Auto-generated from the title when blank
    // (see pre-validate hook) — OLD records saved before this field existed
    // keep working because public routes also resolve by _id.
    slug: { type: String, default: '', lowercase: true, trim: true, index: true },
    // Legacy free-text description — kept as the fallback body/summary so
    // every existing record still renders exactly as before.
    description: { type: String, default: '' },
    // New structured content (all optional; empty sections are never rendered)
    shortDescription: { type: String, default: '', trim: true },
    fullDescription: { type: String, default: '' },
    challenge: { type: String, default: '' },
    solution: { type: String, default: '' },
    results: { type: String, default: '' },
    technologies: { type: [String], default: [] },
    tags: { type: [String], default: [] },
    category: { type: String, default: '' },
    clientName: { type: String, default: '', trim: true }, // shown ONLY if admin fills it
    projectDate: { type: Date, default: null },
    // image = cover (public URL, S3 or external); imageKey = S3 object key when
    // uploaded through the admin panel (empty for external URLs)
    image: { type: String, default: '' },
    imageKey: { type: String, default: '' },
    imageAlt: { type: String, default: '', trim: true },
    gallery: { type: [gallerySchema], default: [] },
    link: { type: String, default: '' },
    featured: { type: Boolean, default: false },
    visible: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
    // English content overlay (lib/localize.js) — optional, Arabic fallback.
    // galleryAlts maps by INDEX onto gallery[] (display-only alt text).
    // Slugs stay Arabic-safe and shared across locales — only the /en URL
    // prefix distinguishes the English page.
    en: {
      title: { type: String, default: '', trim: true },
      description: { type: String, default: '' },
      shortDescription: { type: String, default: '', trim: true },
      fullDescription: { type: String, default: '' },
      challenge: { type: String, default: '' },
      solution: { type: String, default: '' },
      results: { type: String, default: '' },
      tags: { type: [String], default: [] },
      category: { type: String, default: '', trim: true },
      imageAlt: { type: String, default: '', trim: true },
      galleryAlts: { type: [String], default: [] },
    },
  },
  { timestamps: true }
);

/* Slug generation — Arabic-safe: keeps Arabic/Latin letters and digits,
   collapses everything else into single dashes. */
export function slugifyTitle(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/[^\p{Script=Arabic}a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/* New/edited items get a slug automatically; a numeric suffix resolves
   collisions. Old records without a slug stay valid (resolved by _id). */
portfolioItemSchema.pre('validate', async function ensureSlug(next) {
  try {
    if (!this.slug && this.title) {
      const base = slugifyTitle(this.title) || `project-${String(this._id).slice(-6)}`;
      let candidate = base;
      let n = 2;
      // eslint-disable-next-line no-await-in-loop
      while (await this.constructor.exists({ slug: candidate, _id: { $ne: this._id } })) {
        candidate = `${base}-${n}`;
        n += 1;
      }
      this.slug = candidate;
    }
    next();
  } catch (err) {
    next(err);
  }
});

export default mongoose.model('PortfolioItem', portfolioItemSchema);
