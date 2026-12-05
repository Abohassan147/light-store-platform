import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import api from '../api/axios';

// Customer auth (Discord OAuth, httpOnly cookie session).
// The single identity in the app: the httpOnly session cookie set by the
// Discord/Google OAuth callback. Admin privilege is a live guild-role check
// layered on this same session, not a separate login.
const UserContext = createContext(null);

export function UserProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      // /auth/me returns null (200) for anonymous visitors — a normal state,
      // not an error, so public pages stay free of red console noise
      const { data } = await api.get('/auth/me');
      setUser(data || null);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Full page redirect to the backend OAuth entry; returnTo brings the
  // user back to where they were (e.g. the order form) after login
  const loginWithDiscord = (returnTo = '/') => {
    window.location.href = `${api.defaults.baseURL}/auth/discord?returnTo=${encodeURIComponent(returnTo)}`;
  };

  const loginWithGoogle = (returnTo = '/') => {
    window.location.href = `${api.defaults.baseURL}/auth/google?returnTo=${encodeURIComponent(returnTo)}`;
  };

  // Attach a second provider to the CURRENT account (from the Account page)
  const linkProvider = (provider, returnTo = '/account') => {
    window.location.href = `${api.defaults.baseURL}/auth/${provider}?mode=link&returnTo=${encodeURIComponent(returnTo)}`;
  };

  const logout = async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      // Cookie may already be gone
    }
    setUser(null);
  };

  return (
    <UserContext.Provider
      value={{ user, loading, loginWithDiscord, loginWithGoogle, linkProvider, logout, refresh }}
    >
      {children}
    </UserContext.Provider>
  );
}

export function useUser() {
  return useContext(UserContext);
}
