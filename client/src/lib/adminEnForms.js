/* Pure form/payload logic for the optional-English inputs of the two
   singleton-style admin editors (PoliciesManage, SettingsManage). Kept out of
   the components for the same reason serviceForm.js exists — the project has
   no React test runner, so anything worth testing lives in a plain module.

   Server contracts (routes/admin.js — do not invent fields):
     PUT /api/admin/policies/:key  →  { title, content, en: { title, content } }
       · `en` present = whole-object replace; the English variant NEVER bumps
         the policy version (only base-content changes do).
     PUT /api/admin/settings       →  { ..., en: { siteName, subtitle,
                                                   footerText, responseTime } }
       · same whole-object-replace rule; every other settings section is
         untouched by the `en` key.

   Empty strings are the fallback signal: the public localizer overlays only
   NON-empty en.* values, so clearing an English field simply re-exposes the
   Arabic — it can never erase the Arabic source. */

const t = (v) => String(v ?? '').trim();

// ---------- policies ----------

export const EMPTY_POLICY_EN = { title: '', content: '' };

// The editor's working copy: an untouched policy has NO draft entry, so the
// form mirrors the stored document (including its saved English variant).
export function policyForm(policy, draft) {
  if (draft) return draft;
  return {
    title: policy.title,
    content: policy.content,
    en: {
      title: policy.en?.title || '',
      content: policy.en?.content || '',
    },
  };
}

// Dirty = any base OR English field differs from the stored document.
export function policyDirty(policy, draft) {
  if (!draft) return false;
  return (
    draft.title !== policy.title ||
    draft.content !== policy.content ||
    draft.en.title !== (policy.en?.title || '') ||
    draft.en.content !== (policy.en?.content || '')
  );
}

// Exactly the shape PUT /api/admin/policies/:key consumes — nothing more.
// Base fields keep their long-standing untrimmed pass-through (the server
// trims); the en fields trim here to match the server sanitizer byte-for-byte.
export function policyPayload(form) {
  return {
    title: form.title,
    content: form.content,
    en: { title: t(form.en?.title), content: t(form.en?.content) },
  };
}

// ---------- settings ----------

export const SETTINGS_EN_FIELDS = ['siteName', 'subtitle', 'footerText', 'responseTime'];

// Initial form slice from GET /api/admin/settings (absent en = all empty).
export function settingsEnForm(data) {
  return Object.fromEntries(SETTINGS_EN_FIELDS.map((k) => [k, data?.en?.[k] || '']));
}

// Exactly the four supported keys, trimmed — currency/media/Discord/technical
// settings never ride inside `en`.
export function settingsEnPayload(en) {
  return Object.fromEntries(SETTINGS_EN_FIELDS.map((k) => [k, t(en?.[k])]));
}
