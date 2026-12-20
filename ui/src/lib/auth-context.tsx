"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  apiFetch,
  getAccessToken,
  onAccessTokenChange,
  refreshAccessToken,
  setAccessToken,
} from "@/lib/api";
import type { AuthResponse, PublicUser } from "@/types/chat";

interface AuthContextValue {
  user: PublicUser | null;
  accessToken: string | null;
  isBootstrapping: boolean;
  login: (username: string, password: string) => Promise<PublicUser>;
  register: (input: {
    username: string;
    password: string;
    email?: string;
  }) => Promise<PublicUser>;
  loginAsGuest: () => Promise<PublicUser>;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
  updateDisplayName: (displayName: string) => Promise<PublicUser>;
  ensureSession: () => Promise<PublicUser | null>;
  refreshSilently: () => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [accessToken, setTokenState] = useState<string | null>(() =>
    getAccessToken()
  );
  const [isBootstrapping, setIsBootstrapping] = useState(false);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return onAccessTokenChange((next) => {
      setTokenState(next);
    });
  }, []);

  const scheduleRefresh = useCallback((expiresInSeconds: number) => {
    const scheduleNext = (ttlSeconds: number) => {
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
      // Refresh 60 seconds before expiry so live sockets stay authenticated.
      const delayMs = Math.max(30_000, (ttlSeconds - 60) * 1000);
      refreshTimerRef.current = setTimeout(async () => {
        const refreshed = await refreshAccessToken();
        if (refreshed) {
          setUser(refreshed.user);
          scheduleNext(refreshed.expiresIn);
        } else {
          setUser(null);
        }
      }, delayMs);
    };
    scheduleNext(expiresInSeconds);
  }, []);

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
      }
    };
  }, []);

  const applyAuth = useCallback(
    (data: AuthResponse): PublicUser => {
      setAccessToken(data.accessToken);
      setUser(data.user);
      scheduleRefresh(data.expiresIn);
      return data.user;
    },
    [scheduleRefresh]
  );

  const ensureSession = useCallback(async (): Promise<PublicUser | null> => {
    if (user && getAccessToken()) {
      return user;
    }
    setIsBootstrapping(true);
    try {
      const refreshed = await refreshAccessToken();
      if (!refreshed) {
        setUser(null);
        return null;
      }
      return applyAuth(refreshed);
    } finally {
      setIsBootstrapping(false);
    }
  }, [applyAuth, user]);

  const refreshSilently = useCallback(async (): Promise<string | null> => {
    const refreshed = await refreshAccessToken();
    if (!refreshed) {
      setUser(null);
      return null;
    }
    applyAuth(refreshed);
    return refreshed.accessToken;
  }, [applyAuth]);

  const login = useCallback(
    async (username: string, password: string): Promise<PublicUser> => {
      const data = await apiFetch<AuthResponse>("/auth/login", {
        method: "POST",
        skipAuth: true,
        skipRefreshRetry: true,
        body: JSON.stringify({ username: username.trim(), password }),
      });
      return applyAuth(data);
    },
    [applyAuth]
  );

  const register = useCallback(
    async (input: {
      username: string;
      password: string;
      email?: string;
    }): Promise<PublicUser> => {
      const trimmedEmail = input.email?.trim();
      const payload: {
        username: string;
        password: string;
        email?: string;
      } = {
        username: input.username.trim(),
        password: input.password,
      };
      // Ajv rejects empty string for format:"email"; omit when blank.
      if (trimmedEmail) {
        payload.email = trimmedEmail;
      }
      const data = await apiFetch<AuthResponse>("/auth/register", {
        method: "POST",
        skipAuth: true,
        skipRefreshRetry: true,
        body: JSON.stringify(payload),
      });
      return applyAuth(data);
    },
    [applyAuth]
  );

  const loginAsGuest = useCallback(async (): Promise<PublicUser> => {
    const data = await apiFetch<AuthResponse>("/auth/guest", {
      method: "POST",
      skipAuth: true,
      skipRefreshRetry: true,
      body: JSON.stringify({}),
    });
    return applyAuth(data);
  }, [applyAuth]);

  const logout = useCallback(async (): Promise<void> => {
    if (refreshTimerRef.current) {
      clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }
    try {
      await apiFetch("/auth/logout", {
        method: "POST",
        skipAuth: true,
        skipRefreshRetry: true,
      });
    } catch {
      // Clear local state regardless of network result.
    }
    setAccessToken(null);
    setUser(null);
  }, []);

  const logoutAll = useCallback(async (): Promise<void> => {
    if (refreshTimerRef.current) {
      clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }
    try {
      await apiFetch("/auth/logout-all", { method: "POST" });
    } catch {
      // Clear local state even if server already revoked token.
    }
    setAccessToken(null);
    setUser(null);
  }, []);

  const updateDisplayName = useCallback(
    async (displayName: string): Promise<PublicUser> => {
      const data = await apiFetch<{ user: PublicUser }>("/auth/me", {
        method: "PATCH",
        body: JSON.stringify({ displayName }),
      });
      setUser(data.user);
      return data.user;
    },
    []
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      accessToken,
      isBootstrapping,
      login,
      register,
      loginAsGuest,
      logout,
      logoutAll,
      updateDisplayName,
      ensureSession,
      refreshSilently,
    }),
    [
      user,
      accessToken,
      isBootstrapping,
      login,
      register,
      loginAsGuest,
      logout,
      logoutAll,
      updateDisplayName,
      ensureSession,
      refreshSilently,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return ctx;
}
