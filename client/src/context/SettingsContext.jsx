import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import api from '../api/axios';
import { readCart, writeCart, clearPriceCache } from '../lib/cart';

const SettingsContext = createContext(null);

const defaults = {
  siteName: 'LIGHT STORE',
  subtitle: 'Premium Digital Services',
  discordInviteUrl: '',
  discordTicketUrl: '',
  socialLinks: {},
  footerText: '',
  maintenanceMode: false,
  whatsappNumber: '',
  logoGifUrl: '',
  backgroundImageUrl: '',
  backgroundIntensity: 'light',
  // Multi-currency: what the server can actually serve, and what THIS
  // visitor's requests resolve to (both come from GET /api/settings).
  currencies: ['usd'],
  currency: 'usd',
};

const CURRENCY_KEY = 'ls_currency';

export function SettingsProvider({ children }) {
  const [settings, setSettings] = useState(defaults);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const { data } = await api.get('/settings');
      setSettings({ ...defaults, ...data });
      // The server may have rejected a stale/disabled saved choice — keep the
      // local copy in line with what requests actually resolve to.
      if (data?.currency) localStorage.setItem(CURRENCY_KEY, data.currency);
    } catch {
      // Keep defaults if the API is unreachable
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  /* Switches the presentment currency: persists the choice for the API
     header (localStorage) and the SSR/SEO layer (cookie), blanks the cart's
     price cache (old-currency figures), then reloads so every page refetches
     its prices in the new currency. */
  const setCurrency = useCallback((code) => {
    const c = String(code || '').trim().toLowerCase();
    if (!c) return;
    try {
      localStorage.setItem(CURRENCY_KEY, c);
      document.cookie = `${CURRENCY_KEY}=${c}; path=/; max-age=31536000; SameSite=Lax`;
      writeCart(localStorage, clearPriceCache(readCart(localStorage), c));
    } catch {
      // Private mode — the reload still carries the cookie when possible
    }
    window.location.reload();
  }, []);

  return (
    <SettingsContext.Provider value={{ settings, loading, refresh, setCurrency }}>
      {children}
    </SettingsContext.Provider>
  );
}

export function useSettings() {
  return useContext(SettingsContext);
}
