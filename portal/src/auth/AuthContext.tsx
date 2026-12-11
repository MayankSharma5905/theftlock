import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, ApiError, onSessionExpired, TOKEN_STORAGE_KEYS, tokenStore, type AuthResponse, type User } from "../api";

type AuthState =
  | { status: "loading" }
  | { status: "signedOut"; reason?: "expired" }
  | { status: "signedIn"; user: User }
  | { status: "unreachable"; message: string };

interface AuthContextValue {
  state: AuthState;
  login(email: string, password: string): Promise<void>;
  register(email: string, password: string): Promise<void>;
  logout(): Promise<void>;
  /** Ends every session of the account, on all browsers. Throws if the server can't be reached. */
  logoutEverywhere(): Promise<void>;
  retry(): void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: "loading" });

  const restoreSession = useCallback(async () => {
    if (!tokenStore.access && !tokenStore.refresh) {
      setState({ status: "signedOut" });
      return;
    }
    setState({ status: "loading" });
    try {
      const { user } = await api.me();
      setState({ status: "signedIn", user });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        tokenStore.clear();
        setState({ status: "signedOut" });
      } else {
        // Keep the tokens: the server may just be down.
        setState({ status: "unreachable", message: err instanceof Error ? err.message : "Unknown error" });
      }
    }
  }, []);

  useEffect(() => {
    onSessionExpired(() => setState({ status: "signedOut", reason: "expired" }));
    void restoreSession();
  }, [restoreSession]);

  // Signing out (or in) in one tab applies to the others.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== TOKEN_STORAGE_KEYS.refresh && e.key !== null) return;
      if (!tokenStore.refresh) setState({ status: "signedOut" });
      else if (e.oldValue == null) void restoreSession();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [restoreSession]);

  const value = useMemo<AuthContextValue>(() => {
    const signIn = (res: AuthResponse) => {
      tokenStore.set(res);
      setState({ status: "signedIn", user: res.user });
    };
    return {
      state,
      login: async (email, password) => signIn(await api.login(email, password)),
      register: async (email, password) => signIn(await api.register(email, password)),
      logout: async () => {
        const refreshToken = tokenStore.refresh;
        // Sign out locally first, so a slow or unreachable server never keeps you signed in.
        tokenStore.clear();
        setState({ status: "signedOut" });
        if (refreshToken) await api.logout(refreshToken).catch(() => {});
      },
      logoutEverywhere: async () => {
        await api.logoutAll();
        tokenStore.clear();
        setState({ status: "signedOut" });
      },
      retry: () => void restoreSession(),
    };
  }, [state, restoreSession]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
