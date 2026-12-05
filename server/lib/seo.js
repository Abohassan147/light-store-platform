// Thin re-export of the shared SEO module — the single source of truth lives
// in shared/seo.js and is used verbatim by both the server (head injection,
// sitemap) and the client (client/src/lib/seo.js re-exports the same file).
export * from '../../shared/seo.js';
