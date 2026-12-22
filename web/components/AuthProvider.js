'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '@/lib/api';

const AuthContext = createContext(null);
const KEY = 'kb:auth';

export function AuthProvider({ children }) {
  const [auth, setAuth] = useState({ token: null, user: null, ready: false });

  useEffect(() => {
    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    } catch {
      /* ignore corrupt storage */
    }
    if (!saved?.token) {
      setAuth({ token: null, user: null, ready: true });
      return;
    }
    setAuth({ ...saved, ready: true });
    // Re-validate: the server is the source of truth for the user and role.
    api('/api/auth/me', { token: saved.token })
      .then(({ user }) => {
        const next = { token: saved.token, user };
        localStorage.setItem(KEY, JSON.stringify(next));
        setAuth({ ...next, ready: true });
      })
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) {
          localStorage.removeItem(KEY);
          setAuth({ token: null, user: null, ready: true });
        }
      });
  }, []);

  const signIn = useCallback(({ token, user }) => {
    localStorage.setItem(KEY, JSON.stringify({ token, user }));
    setAuth({ token, user, ready: true });
  }, []);

  const signOut = useCallback(() => {
    localStorage.removeItem(KEY);
    setAuth({ token: null, user: null, ready: true });
  }, []);

  const value = useMemo(() => ({ ...auth, signIn, signOut }), [auth, signIn, signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
