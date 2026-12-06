import React, { createContext, useContext, useEffect, useState } from 'react';
import { api, clearStoredAuth, getStoredToken, getStoredUser, setStoredAuth } from '../api/client';
import type { UserSummary } from '../types/erp';

interface AuthContextValue {
  user: UserSummary | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<UserSummary>;
  logout: () => void;
  hasRole: (...roles: string[]) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserSummary | null>(() => getStoredUser());
  const [loading, setLoading] = useState<boolean>(() => Boolean(getStoredToken()));

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setLoading(false);
      return;
    }
    api
      .get<UserSummary>('/auth/me/')
      .then((u) => {
        setUser(u);
        setStoredAuth(token, u);
      })
      .catch(() => {
        clearStoredAuth();
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, []);

  async function login(username: string, password: string) {
    const res = await api.post<{ access: string; user: UserSummary }>('/auth/login/', {
      username,
      password,
    });
    setStoredAuth(res.access, res.user);
    setUser(res.user);
    return res.user;
  }

  function logout() {
    clearStoredAuth();
    setUser(null);
  }

  function hasRole(...roles: string[]) {
    if (!user) return false;
    if (user.roles.includes('Owner')) return true;
    return roles.some((r) => user.roles.includes(r as UserSummary['roles'][number]));
  }

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, hasRole }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
