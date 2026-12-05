/* Mirrors server/lib/safeRedirect.js — the SERVER is authoritative and
   re-validates `returnTo` both when it stores it and when it redirects with it.
   This copy exists because the client ALSO navigates to the value itself
   (Login.jsx hands it to useNavigate the moment an already-signed-in visitor
   lands on /login), so the check has to hold here too. Keep the two in sync.

   The rule this replaces was `startsWith('/') && !startsWith('//')`, which is
   the classic almost-right check. It stops `//evil.com`, but a URL parser does
   not only separate on `/`:

     - Backslash. In http/https the WHATWG parser treats `\` exactly as `/`, so
       `/\evil.com` parses as protocol-relative and points at evil.com. It
       passes both halves of the old check — this is the bypass behind
       CVE-2025-68470 / GHSA-wrjc-x8rr-h8h6 in React Router's <Link>/useNavigate.
     - Tab, LF and CR. Browsers STRIP these from a URL before parsing it, so
       `/<TAB>/evil.com` is validated as one string and navigated as another.

   Both are handled by stripping first and then demanding a single leading
   slash that is not followed by another separator — a whitelist of shape
   rather than a blacklist of payloads.

   Percent-encoded separators (`/%5Cevil.com`) are deliberately allowed: they
   stay inside the path when parsed and resolve on our own origin. */

// Anything longer is not a real in-app path
const MAX_RETURN_TO = 512;

// Tab (9), LF (10), CR (13): deleted by browsers before a URL is parsed
const STRIPPED_BY_BROWSERS = new Set([9, 10, 13]);

// One leading slash whose next character is not another separator — that
// second separator is what turns a path into an authority (`//host`, `/\host`)
const LOCAL_PATH = /^\/(?![/\\])/;

// Spelled out with char codes rather than a regex escape range: control
// characters are invisible in source and must not be mis-transcribed.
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
  // Strings only, never a coercion — useSearchParams().get() returns null when
  // the parameter is absent, and String(null) would be the literal 'null'.
  if (typeof raw !== 'string') return fallback;
  if (!raw || raw.length > MAX_RETURN_TO) return fallback;
  const stripped = stripAsBrowsersDo(raw);
  if (!LOCAL_PATH.test(stripped)) return fallback;
  if (hasControlChar(stripped)) return fallback;
  return stripped;
}
