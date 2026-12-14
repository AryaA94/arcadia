import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api } from "./api";

export interface User {
  id: number;
  name: string | null;
  email: string | null;
  isGuest: boolean;
  picture: string | null;
  friendCode: string;
  isAdmin: boolean;
}
interface AuthConfig {
  googleClientId: string | null;
  devLogin: boolean;
}
interface AuthState {
  user: User | null;
  /** The server has suspended this browser's account. */
  suspended: boolean;
  ready: boolean;
  config: AuthConfig;
  signInWithGoogle: (credential: string) => Promise<void>;
  devSignIn: (name: string) => Promise<void>;
  /** Start playing with no account. The server makes a temporary guest that becomes the account on sign-in. */
  signInAsGuest: () => Promise<void>;
  signOut: () => Promise<void>;
  /** End every login this account has, on every device. */
  signOutEverywhere: () => Promise<void>;
  /** Forget the signed-in user locally (after the account was deleted). */
  clearUser: () => void;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [suspended, setSuspended] = useState(false);
  const [ready, setReady] = useState(false);
  const [config, setConfig] = useState<AuthConfig>({ googleClientId: null, devLogin: false });

  useEffect(() => {
    Promise.all([api<{ user: User | null; suspended?: boolean }>("/api/me"), api<AuthConfig>("/api/auth/config")])
      .then(([me, cfg]) => {
        setUser(me.user);
        setSuspended(!!me.suspended);
        setConfig(cfg);
      })
      .catch(() => undefined)
      .finally(() => setReady(true));
  }, []);

  const signInWithGoogle = useCallback(async (credential: string) => {
    setUser((await api<{ user: User }>("/api/auth/google", { method: "POST", body: { credential } })).user);
  }, []);
  const devSignIn = useCallback(async (name: string) => {
    setUser((await api<{ user: User }>("/api/auth/dev", { method: "POST", body: { name } })).user);
  }, []);
  const signInAsGuest = useCallback(async () => {
    setUser((await api<{ user: User }>("/api/auth/guest", { method: "POST" })).user);
  }, []);
  const signOut = useCallback(async () => {
    await api("/api/auth/logout", { method: "POST" });
    setUser(null);
  }, []);

  const signOutEverywhere = useCallback(async () => {
    await api("/api/auth/logout-all", { method: "POST" });
    setUser(null);
  }, []);
  const clearUser = useCallback(() => setUser(null), []);

  const value = useMemo(
    () => ({ user, suspended, ready, config, signInWithGoogle, devSignIn, signInAsGuest, signOut, signOutEverywhere, clearUser }),
    [user, suspended, ready, config, signInWithGoogle, devSignIn, signInAsGuest, signOut, signOutEverywhere, clearUser],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}
