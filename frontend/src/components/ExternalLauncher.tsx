import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../api";
import type { Game } from "@hub/types";
import { useGames } from "../useGames";

/** A partner game lives on its own website. The hub sends the player there signed in; the game's server reports the
 *  finished result back, so nothing is typed in or sent from this page. */
export function ExternalLauncher({ game }: { game: Game }) {
  const { reload } = useGames();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const status = game.status;
  const done = status?.state === "done";

  // Coming back with the browser's Back button should show the result that was just saved.
  useEffect(() => {
    const onShow = () => reload();
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, [reload]);

  async function open() {
    setBusy(true);
    setError(null);
    try {
      const { url } = await api<{ url: string }>(`/api/games/${game.key}/launch`, { method: "POST" });
      window.location.assign(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "couldn't open the game");
      setBusy(false);
    }
  }

  return (
    <section className="card flex flex-col gap-4 p-5" aria-label={`Play ${game.name}`}>
      {done && status.state === "done" ? (
        <p data-testid="external-status">Today's result is in: <strong>{status.points ?? 0}</strong> points on the leaderboard.</p>
      ) : (
        <p className="text-dim">Finish today's game and your score is added to the leaderboard automatically.</p>
      )}
      <button className="btn w-fit" onClick={open} disabled={busy}>
        <ExternalLink size={16} aria-hidden="true" /> {busy ? "Opening…" : done ? `Open ${game.name}` : `Play ${game.name}`}
      </button>
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
    </section>
  );
}
