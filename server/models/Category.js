import mongoose from 'mongoose';

const categorySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    icon: { type: String, default: '' },
    // Optional big homepage section this category belongs to (free text set by
    // the admin, e.g. "قسم الديسكورد"). Categories sharing the same group are
    // rendered together under one large divider banner on the homepage;
    // empty = the category stands alone (no banner).
    group: { type: String, default: '', trim: true },
    // Optional banner drawn above this category's homepage carousel, shown at
    // the artwork's own natural size. image = public URL; imageKey = S3 key
    // when uploaded via the admin panel. imageShowTitle is OFF by default —
    // uploaded artwork normally carries the category name already. No image →
    // the plain text row header renders.
    image: { type: String, default: '' },
    imageKey: { type: String, default: '' },
    imageAlt: { type: String, default: '', trim: true },
    // Intrinsic pixel size from the uploaded file's header — see HomeGroup
    imageWidth: { type: Number, default: 0 },
    imageHeight: { type: Number, default: 0 },
    imageShowTitle: { type: Boolean, default: false },
    // Optional short intro shown as the category page H2/description and used as
    // the meta-description fallback. Optional SEO overrides mirror the service
    // fields — all blank by default, never required (see lib/seo.js).
    description: { type: String, default: '', trim: true },
    seoTitle: { type: String, default: '', trim: true },
    seoDescription: { type: String, default: '', trim: true },
    seoKeywords: { type: String, default: '', trim: true },
    visible: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
    // English content overlay (lib/localize.js) — optional, Arabic fallback.
    // `group` is NOT here: it is the join key to HomeGroup.name and stays the
    // Arabic string; the section's display name translates via HomeGroup.en.
    en: {
      name: { type: String, default: '', trim: true },
      description: { type: String, default: '', trim: true },
      imageAlt: { type: String, default: '', trim: true },
      seoTitle: { type: String, default: '', trim: true },
      seoDescription: { type: String, default: '', trim: true },
      seoKeywords: { type: String, default: '', trim: true },
    },
  },
  { timestamps: true }
);

export default mongoose.model('Category', categorySchema);
