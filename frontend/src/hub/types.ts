/** What a verified game's UI (games/<key>/ui/index.tsx) receives, and the shapes the hub API returns. */

export interface ScoreRule {
  mode: "linear" | "table";
  min?: number;
  max?: number;
  higherIsBetter?: boolean;
  label?: string;
  steps?: [number, number][];
}

export type GameStatus =
  | { state: "new" | "playing" }
  | { state: "done"; points?: number; best?: number | null; plays?: number; verified: boolean };

export interface Game {
  key: string;
  name: string;
  tagline: string;
  type: "verified" | "sandboxed" | "external";
  cadence: "daily" | "anytime";
  verified: boolean;
  cover: string;
  entry: string | null;
  score: ScoreRule;
  status: GameStatus | null;
}

export interface VerifiedGameProps<View = any, Info = any> {
  game: Game;
  /** The player's public game state, as produced by the game's server.py `view()`. */
  view: View;
  /** Static public data from the game's `info()`, or null if it has none. */
  info: Info | null;
  /** True while a move is being sent. */
  busy: boolean;
  /** Send a move; the server validates it and returns the new view. Rejects with the server's message. */
  act: (action: Record<string, unknown>) => Promise<void>;
}
