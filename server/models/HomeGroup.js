import mongoose from 'mongoose';

/* Admin-uploaded banner image for one homepage "big section" (the group
   names typed on categories — "قسم الديسكورد", "قسم الألعاب"…). Matched to
   sections by exact name. No image (or no record) → the homepage renders
   its built-in gold CSS banner, so nothing ever breaks.

   image = public URL; imageKey = S3 key when uploaded via the admin panel.
   showTitle is OFF by default: uploaded artwork almost always contains the
   section name already, and drawing it again produced a doubled title. Turn
   it on only for plain background artwork. */
const homeGroupSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    image: { type: String, default: '' },
    imageKey: { type: String, default: '' },
    imageAlt: { type: String, default: '', trim: true },
    // Intrinsic pixel size, read from the file header on upload. Rendered as
    // the <img> width/height attributes so the browser reserves the artwork's
    // exact aspect ratio before it downloads.
    imageWidth: { type: Number, default: 0 },
    imageHeight: { type: Number, default: 0 },
    showTitle: { type: Boolean, default: false },
    // Preview/SEO overrides for the section's shareable link
    // (/services?section=<name>) — all optional; blank falls back to text
    // generated from the section name (shared/seo.js sectionSeo).
    seoTitle: { type: String, default: '', trim: true },
    seoDescription: { type: String, default: '', trim: true },
    seoKeywords: { type: String, default: '', trim: true },
    // English display name (lib/localize.js overlay). The unique Arabic
    // `name` above remains the join key to Category.group — this is display
    // only and never participates in matching.
    en: {
      name: { type: String, default: '', trim: true },
      imageAlt: { type: String, default: '', trim: true },
      seoTitle: { type: String, default: '', trim: true },
      seoDescription: { type: String, default: '', trim: true },
      seoKeywords: { type: String, default: '', trim: true },
    },
  },
  { timestamps: true }
);

export default mongoose.model('HomeGroup', homeGroupSchema);
