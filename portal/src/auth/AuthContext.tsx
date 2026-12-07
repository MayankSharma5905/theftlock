import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, ApiError, onSessionExpired, tokenStore, type AuthResponse, type User } from "../api";

type AuthState =
  | { status: "loading" }
  | { status: "signedOut"; reason?: "expired" }
  | { status: "signedIn"; user: User }
  | { status: "unreachable"; message: string };

interface AuthContextValue {
  state: AuthState;
  login(email: string, password: string): Promise<void>;
  register(email: string, password: string): Promise<void>;
  logout(): void;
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

  const value = useMemo<AuthContextValue>(() => {
    const signIn = (res: AuthResponse) => {
      tokenStore.set(res);
      setState({ status: "signedIn", user: res.user });
    };
    return {
      state,
      login: async (email, password) => signIn(await api.login(email, password)),
      register: async (email, password) => signIn(await api.register(email, password)),
      logout: () => {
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
