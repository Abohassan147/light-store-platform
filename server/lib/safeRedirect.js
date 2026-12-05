/* The single rule for "is this a local path we may send a visitor back to".
 *
 * Used by the OAuth start endpoints for `?returnTo=`, which is the only place
 * a visitor-supplied value survives a round trip and comes back out as a
 * redirect target. Mirrored in client/src/lib/safeRedirect.js — keep the two
 * files in sync.
 *
 * The rule this replaces was `startsWith('/') && !startsWith('//')`, which is
 * the classic almost-right check. It stops `//evil.com`, but a URL parser does
 * not only treat `/` as a separator:
 *
 *   - Backslash. In every special scheme (http/https), the WHATWG parser
 *     treats `\` exactly as `/`. So `/\evil.com` parses as a protocol-relative
 *     URL pointing at evil.com — it passes both halves of the old check and is
 *     the bypass behind CVE-2025-68470 / GHSA-wrjc-x8rr-h8h6 in React Router.
 *   - Tab, LF and CR. Browsers STRIP these anywhere in a URL before parsing,
 *     so `/<TAB>/evil.com` is validated as one thing and navigated as another.
 *
 * Both are handled by stripping first and then demanding a single leading
 * slash that is not followed by another separator. The check is a whitelist of
 * shape, not a blacklist of payloads, so it does not need to keep up with the
 * next encoding trick.
 *
 * Percent-encoded separators (`/%5Cevil.com`) are deliberately allowed through:
 * they stay inside the path when the URL is parsed and never reach the
 * authority, so they resolve on our own origin.
 *
 * On the server this is defence in depth rather than a live hole — both OAuth
 * callbacks redirect to `${clientHome()}${saved.r}`, and that absolute origin
 * prefix already pins the host whatever the stored path looks like. The guard
 * still has to be correct on its own: it is what the value is checked against
 * before it is stored, and the next caller may not prefix an origin.
 */

// Anything longer is not a real in-app path, and a redirect target is a poor
// place to let an unbounded string through.
const MAX_RETURN_TO = 512;

// Tab (9), LF (10) and CR (13): browsers delete these from a URL before
// parsing it, so the string we validate must have them removed too.
const STRIPPED_BY_BROWSERS = new Set([9, 10, 13]);

// One leading slash, and the next character must not be another separator —
// that second separator is what turns a path into an authority (`//host`,
// `/\host`).
const LOCAL_PATH = /^\/(?![/\\])/;

// Spelled out with char codes rather than a regex escape range: this is the
// part that must not be mis-transcribed, and control characters are invisible
// in source.
function stripAsBrowsersDo(value) {
  let out = '';
  for (const ch of value) {
    if (!STRIPPED_BY_BROWSERS.has(ch.charCodeAt(0))) out += ch;
  }
  return out;
}

function hasControlChar(value) {
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

export function safeReturnTo(raw, fallback = '/') {
  /* Strings only, never a coercion. Express query parsing hands back an array
     for a repeated `?returnTo=a&returnTo=b` and an object for `?returnTo[x]=y`,
     and String(['/a']) is '/a' — so coercing would let a caller pick the shape
     of the value and slip something past a check written for a string. */
  if (typeof raw !== 'string') return fallback;
  const value = raw;
  if (!value || value.length > MAX_RETURN_TO) return fallback;
  const stripped = stripAsBrowsersDo(value);
  if (!LOCAL_PATH.test(stripped)) return fallback;
  // Whatever control characters survived the strip: a real path never has one
  if (hasControlChar(stripped)) return fallback;
  return stripped;
}
