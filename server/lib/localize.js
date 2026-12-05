// English-content overlay. Every localizable model stores its Arabic base
// fields plus an optional `en` sub-object (same field names); for an English
// request each NON-EMPTY en.* value replaces its base twin and the `en`
// object is stripped — so the public API keeps returning the exact same flat
// shape and no client component knows locales exist. Arabic requests just get
// the base document (en stripped).
//
// Special shapes:
//  - en.orderQuestions maps by INDEX onto orderQuestions[] and overlays only
//    label/options (type/required stay authoritative on the base question).
//  - en.galleryAlts maps by INDEX onto gallery[].alt.

const isFilled = (v) =>
  Array.isArray(v) ? v.length > 0 : typeof v === 'string' ? v.trim() !== '' : false;

export function localizeDoc(docOrObj, locale = 'ar') {
  if (!docOrObj) return docOrObj;
  const obj =
    typeof docOrObj.toObject === 'function' ? docOrObj.toObject() : { ...docOrObj };
  const en = obj.en;
  delete obj.en;
  if (locale !== 'en' || !en || typeof en !== 'object') return obj;

  for (const [key, value] of Object.entries(en)) {
    if (key === 'orderQuestions') {
      if (Array.isArray(value) && Array.isArray(obj.orderQuestions)) {
        obj.orderQuestions = obj.orderQuestions.map((q, i) => {
          const t = value[i];
          if (!t) return q;
          return {
            ...q,
            label: isFilled(t.label) ? t.label : q.label,
            options:
              Array.isArray(t.options) && t.options.length === (q.options || []).length && t.options.every(isFilled)
                ? t.options
                : q.options,
          };
        });
      }
      continue;
    }
    if (key === 'galleryAlts') {
      if (Array.isArray(value) && Array.isArray(obj.gallery)) {
        obj.gallery = obj.gallery.map((g, i) =>
          isFilled(value[i]) ? { ...g, alt: value[i] } : g
        );
      }
      continue;
    }
    if (isFilled(value)) obj[key] = value;
  }
  return obj;
}

export function localizeDocs(list, locale = 'ar') {
  return (list || []).map((d) => localizeDoc(d, locale));
}
