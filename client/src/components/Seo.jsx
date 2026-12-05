import { useEffect } from 'react';
import { applyHead } from '../lib/head';

// Declarative <head> control for a page. Pass a SEO descriptor built by
// lib/seo.js (homeSeo, serviceSeo, categorySeo, …). On mount and whenever the
// descriptor changes, it reconciles the document <head> in place — updating
// the tags the server already rendered rather than duplicating them.
//
// Usage:
//   <Seo seo={serviceSeo(service, { settings })} />
export default function Seo({ seo }) {
  // Serialize so the effect re-runs only when the descriptor actually changes
  const key = seo ? JSON.stringify(seo) : '';
  useEffect(() => {
    if (seo) applyHead(seo);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
