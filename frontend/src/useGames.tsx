import { createContext, useContext, useState, type ReactNode } from "react";
import { api } from "./api";
import type { Game } from "@hub/types";
import { useFetch } from "./useFetch";
import { useAuth } from "./useAuth";

interface GamesState {
  games: Game[];
  date: string | null;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
  query: string;
  setQuery: (q: string) => void;
  /** Games whose name or tagline contain the search text. */
  filter: (games: Game[]) => Game[];
}
const Ctx = createContext<GamesState | null>(null);

/** The catalogue comes from the server's registry, with the signed-in player's status on each game. */
export function GamesProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [query, setQuery] = useState("");
  const { data, loading, error, reload } = useFetch(() => api<{ date: string; games: Game[] }>("/api/games"), [user?.id ?? 0]);
  const filter = (games: Game[]) => {
    const q = query.trim().toLowerCase();
    return q ? games.filter((g) => g.name.toLowerCase().includes(q) || g.tagline.toLowerCase().includes(q)) : games;
  };
  return <Ctx.Provider value={{ games: data?.games ?? [], date: data?.date ?? null, loading, error, reload, query, setQuery, filter }}>{children}</Ctx.Provider>;
}

export function useGames(): GamesState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useGames outside GamesProvider");
  return v;
}
