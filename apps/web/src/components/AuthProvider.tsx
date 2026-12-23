"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import type { LiveEvent, UserRole } from "@nightguard/shared";
import { apiFetch, getStoredToken, getWebSocketUrl, setStoredToken } from "../lib/api";

export interface AuthUser {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly role: UserRole;
}

interface AuthContextValue {
  readonly user: AuthUser | null;
  readonly token: string | null;
  readonly loading: boolean;
  readonly wsConnected: boolean;
  readonly liveEvents: readonly LiveEvent[];
  readonly login: (email: string, password: string) => Promise<void>;
  readonly logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { readonly children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [wsConnected, setWsConnected] = useState(false);
  const [liveEvents, setLiveEvents] = useState<LiveEvent[]>([]);

  useEffect(() => {
    const existing = getStoredToken();
    if (!existing) {
      setLoading(false);
      return;
    }
    setToken(existing);
    apiFetch<{ user: AuthUser }>("/api/v1/auth/me")
      .then((res) => setUser(res.user))
      .catch(() => {
        setStoredToken(null);
        setToken(null);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!token || !user) {
      setWsConnected(false);
      return;
    }
    let active = true;
    const ws = new WebSocket(getWebSocketUrl(token));
    ws.onopen = () => {
      if (active) setWsConnected(true);
    };
    ws.onclose = () => {
      if (active) setWsConnected(false);
    };
    ws.onerror = () => {
      if (active) setWsConnected(false);
    };
    ws.onmessage = (evt) => {
      try {
        const parsed = JSON.parse(String(evt.data)) as LiveEvent;
        if (active) {
          setLiveEvents((prev) => [parsed, ...prev].slice(0, 120));
        }
      } catch {
        // ignore malformed frames
      }
    };
    return () => {
      active = false;
      ws.close();
    };
  }, [token, user]);

  const login = async (email: string, password: string) => {
    const res = await apiFetch<{ token: string; user: AuthUser }>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password })
    });
    setStoredToken(res.token);
    setToken(res.token);
    setUser(res.user);
  };

  const logout = () => {
    setStoredToken(null);
    setToken(null);
    setUser(null);
    setLiveEvents([]);
  };

  return (
    <AuthContext.Provider value={{ user, token, loading, wsConnected, liveEvents, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
