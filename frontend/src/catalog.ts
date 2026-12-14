import type { Game } from "@hub/types";

/** A game as the store lists it: the hub's Game plus what the catalog adds. */
export interface CatalogGame extends Game {
  genres: string[];
  tags: string[];
  features: string[];
  banner: string | null;
  releaseDate: string | null;
  featured: boolean;
  external: boolean;
  isFavorite: boolean;
  stats: { plays: number; players: number };
}

export interface Personal { plays: number; best: number | null; lastPlayedAt: string | null }
export interface LibraryGame extends CatalogGame { personal: Personal }

export interface StoreData {
  date: string;
  total: number;
  featured: CatalogGame[];
  recentlyAdded: CatalogGame[];
  popular: CatalogGame[];
  trending: CatalogGame[];
  recommended: CatalogGame[];
  recentlyPlayed: CatalogGame[];
  collections: { id: string; name: string; description: string; games: CatalogGame[] }[];
}

export interface Facets {
  genres: { id: string; label: string; count: number }[];
  features: { id: string; count: number }[];
  cadence: Record<string, number>;
  type: Record<string, number>;
}

export interface CatalogPage { items: CatalogGame[]; total: number; page: number; pages: number; facets: Facets; sort: string }

export interface GameDetailData extends Omit<CatalogGame, "genres"> {
  genres: { id: string; label: string }[];
  description: string;
  developer: { name: string; url?: string } | null;
  version: string | null;
  screenshots: string[];
  stats: { plays: number; players: number; players30: number };
  personal: Personal | null;
  similar: CatalogGame[];
}

export interface LibraryData {
  continuePlaying: LibraryGame[];
  recentlyPlayed: LibraryGame[];
  favorites: LibraryGame[];
  history: { items: { id: number; game: string; name: string; playedOn: string; raw: number; points: number; verified: boolean }[]; total: number; page: number; pages: number };
}

export const FEATURE_LABELS: Record<string, string> = {
  "single-player": "Single player",
  multiplayer: "Multiplayer",
  "daily-challenge": "Daily challenge",
  "touch-friendly": "Touch friendly",
  keyboard: "Keyboard",
  sound: "Sound",
};

export function formatDate(iso: string | null): string {
  if (!iso) return "";
  return new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}

/** "Today", "Yesterday" or the date: when the player last touched a game. */
export function lastPlayed(iso: string | null): string {
  if (!iso) return "Not played yet";
  const then = new Date(iso);
  const days = Math.floor((Date.now() - then.getTime()) / 86_400_000);
  if (days <= 0) return "Played today";
  if (days === 1) return "Played yesterday";
  return `Played ${then.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}

/** What a game's score means, in plain words, by who computes it. */
export function scoringNote(type: Game["type"]): string {
  if (type === "verified") return "Arcadia's server runs this game and works out your score, so it is verified.";
  if (type === "external") return "You play on the game's own website. Its server reports your finished score to Arcadia, so it is verified.";
  return "This game runs in your browser and reports its own score, so Arcadia can't check it. Scores are marked unverified and never count in leagues.";
}
