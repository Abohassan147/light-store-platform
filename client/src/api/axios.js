import axios from 'axios';
import i18n from '../i18n';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  withCredentials: true,
});

api.interceptors.request.use((config) => {
  // No Authorization header: admin identity is the httpOnly session cookie
  // (withCredentials above) plus a live Discord role check. The Bearer token
  // of the removed email/password admin login is gone, and the server no
  // longer reads Authorization for privilege at all.
  // Presentment-currency choice — the server resolves and validates it
  // (lib/currency.js); an unknown/disabled code simply falls back there.
  const currency = localStorage.getItem('ls_currency');
  if (currency) config.headers['X-Currency'] = currency;
  // Locale from the URL prefix, not the ls_locale cookie: during the
  // / ↔ /en route switch the remounting pages fetch BEFORE LocaleShell's
  // effect rewrites the cookie, so cookie-driven requests came back in the
  // previous language. The pathname is already the new one when any fetch
  // fires. Admin routes have no /en prefix and stay Arabic.
  config.headers['X-Locale'] = /^\/en(\/|$)/.test(window.location.pathname) ? 'en' : 'ar';
  return config;
});

/* Deploy restarts leave a 3–5 second window where nginx answers 502 for
   every request. A read that lands in it is retried transparently (twice,
   spaced out) instead of surfacing an empty page to whoever clicked during
   the restart. GETs only — retrying a POST could double an order. Registered
   BEFORE the tagging interceptor below, so a request that recovers never
   reaches the error path at all. */
const RETRIABLE_STATUS = new Set([502, 503, 504]);
api.interceptors.response.use(
  (res) => res,
  async (error) => {
    const config = error.config;
    const retriable =
      RETRIABLE_STATUS.has(error.response?.status) ||
      (!error.response && !axios.isCancel(error) && error.code !== 'ERR_CANCELED');
    if (config && String(config.method).toLowerCase() === 'get' && retriable) {
      config.__retries = (config.__retries || 0) + 1;
      if (config.__retries <= 2) {
        await new Promise((resolve) => setTimeout(resolve, 1500 * config.__retries));
        return api.request(config);
      }
    }
    return Promise.reject(error);
  }
);

/* Did this response come from OUR API, or from something in front of it?

   The app always answers JSON. Cloudflare's WAF/bot challenge and nginx's own
   error pages answer HTML. So an HTML body on an /api/ call means the request
   was intercepted at the edge and never reached the server — a completely
   different problem from "the server rejected it", and one the admin fixes by
   reloading the page (a navigation re-runs the challenge and issues a fresh
   cf_clearance cookie, while a background XHR cannot). */
function isEdgeInterception(error) {
  const response = error.response;
  if (!response) return false;
  const contentType = String(response.headers?.['content-type'] || '');
  if (contentType.includes('application/json')) return false;
  // An HTML body, or a string that opens like a document
  const body = response.data;
  if (contentType.includes('text/html')) return true;
  return typeof body === 'string' && /^\s*<(?:!doctype|html)/i.test(body);
}

api.interceptors.response.use(
  (res) => res,
  (error) => {
    const url = error.config?.url || '';
    const status = error.response?.status;

    /* Tag the error with a machine code the pages can translate. Without this
       an edge challenge surfaced as a bare "تعذر الحفظ", which sent admins
       hunting for a bug in the form while the request had never arrived.
       friendlyMessage is kept for any caller reading it directly; it is
       resolved through the errors catalog in the page's current locale. */
    if (isEdgeInterception(error)) {
      error.isEdgeBlock = true;
      error.friendlyCode = 'edge_block';
    } else if (!error.response) {
      error.isNetworkError = true;
      error.friendlyCode = navigator.onLine ? 'network_down' : 'network_offline';
    }
    if (error.friendlyCode) {
      error.friendlyMessage = i18n.t(`errors:${error.friendlyCode}`);
    }

    /* An expired/revoked admin session inside the panel sends the admin back
       to the sign-in page. The session itself is an httpOnly cookie, so there
       is nothing to clear here — the redirect is the whole action.

       /auth/me is excluded: it returns 401 for any visitor who isn't a
       logged-in customer, which must not bounce an admin out of the panel.

       An edge block is explicitly NOT treated as an expired session — logging
       the admin out over a Cloudflare challenge would discard their unsaved
       work for no reason. */
    if (
      status === 401 &&
      !error.isEdgeBlock &&
      !url.includes('/auth/me') &&
      window.location.pathname.startsWith('/admin') &&
      window.location.pathname !== '/admin/login'
    ) {
      window.location.href = '/admin/login';
    }
    return Promise.reject(error);
  }
);

/* Single place that turns any thrown request error into something worth
   showing. Use instead of reading err.response.data.message directly.
   Resolution order:
   1. edge/network codes set by the interceptor above (errors catalog);
   2. a machine `code` in the API error payload that the errors catalog
      knows — the hook a localized server phase plugs into;
   3. the server's free-text message;
   4. the caller's fallback (default: the generic catalog message). */
export function apiErrorMessage(error, fallback) {
  if (error?.friendlyCode && i18n.exists(`errors:${error.friendlyCode}`)) {
    return i18n.t(`errors:${error.friendlyCode}`);
  }
  if (error?.friendlyMessage) return error.friendlyMessage;
  const code = error?.response?.data?.code;
  if (code && i18n.exists(`errors:${code}`)) {
    // params carries the message's dynamic bits ({{title}}, {{max}}, …)
    return i18n.t(`errors:${code}`, error.response.data.params || {});
  }
  return (
    error?.response?.data?.message ||
    (fallback !== undefined ? fallback : i18n.t('errors:unexpected'))
  );
}

export default api;
