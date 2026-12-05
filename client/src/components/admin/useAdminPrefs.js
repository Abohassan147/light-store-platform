import { useCallback, useEffect, useState } from 'react';

/* Per-admin UI preferences, in ONE versioned localStorage key.

   One key rather than a key per setting: the panel gains settings over time,
   and scattered keys are impossible to clear or migrate. Bumping the version
   suffix retires every stale shape at once.

   Storage is best-effort — Safari private mode throws on setItem, and a
   preference is never worth breaking a page over. */

const KEY = 'ls_admin_prefs_v1';

const DEFAULTS = {
  servicesView: 'grid', // 'grid' | 'table'
  dashboardRange: '30d', // '7d' | '30d' | '12m'
  sidebarCollapsed: false,
};

function read() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw);
    // Merge over defaults so a key added later is present for existing admins
    return parsed && typeof parsed === 'object' ? { ...DEFAULTS, ...parsed } : { ...DEFAULTS };
  } catch {
    return { ...DEFAULTS };
  }
}

/* Cross-hook sync: two components using useAdminPrefs must not hold diverging
   copies (the sidebar toggle and the layout both read sidebarCollapsed). */
const listeners = new Set();

export default function useAdminPrefs() {
  const [prefs, setPrefs] = useState(read);

  useEffect(() => {
    listeners.add(setPrefs);
    return () => listeners.delete(setPrefs);
  }, []);

  const setPref = useCallback((key, value) => {
    setPrefs((current) => {
      const next = { ...current, [key]: value };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        // Storage unavailable — the preference still applies for this session
      }
      for (const listener of listeners) {
        if (listener !== setPrefs) listener(next);
      }
      return next;
    });
  }, []);

  return [prefs, setPref];
}
