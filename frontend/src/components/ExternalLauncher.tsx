import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../api";
import type { Game } from "@hub/types";
import { useGames } from "../useGames";

/** A partner game lives on its own website, so it opens in a new tab and the hub stays where it is. The hub sends the
 *  player there signed in; the game's server reports the finished result back, so nothing is typed in or sent from this
 *  page. */
export function ExternalLauncher({ game }: { game: Game }) {
  const { reload } = useGames();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const status = game.status;
  const done = status?.state === "done";

  // The game plays in another tab, so refresh the result whenever the player comes back to this one (or uses Back).
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") void reload(); };
    window.addEventListener("pageshow", refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [reload]);

  async function open() {
    setBusy(true);
    setError(null);
    setBlocked(null);
    // Open the tab on the click itself (browsers only allow that), then point it at the game once the hub has the sign-in.
    const tab = window.open("", "_blank");
    if (tab) {
      tab.opener = null; // the game's site gets no handle back to the hub
      try {
        tab.document.title = game.name;
        tab.document.body.style.cssText = "margin:0;display:grid;place-items:center;min-height:100vh;background:#0d0d0f;color:#9a9aa2;font:15px system-ui,sans-serif";
        tab.document.body.textContent = `Opening ${game.name}…`;
      } catch {
        /* the placeholder is a nicety */
      }
    }
    try {
      const { url } = await api<{ url: string }>(`/api/games/${game.key}/launch`, { method: "POST" });
      if (tab) tab.location.href = url;
      else setBlocked(url); // a pop-up blocker stopped the tab: offer the same address as a plain link
    } catch (e) {
      tab?.close();
      setError(e instanceof Error ? e.message : "couldn't open the game");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card flex flex-col gap-4 p-5" aria-label={`Play ${game.name}`}>
      {done && status.state === "done" ? (
        <p data-testid="external-status">Today's result is in: <strong>{status.points ?? 0}</strong> points on the leaderboard.</p>
      ) : (
        <p className="text-dim">{game.name} opens in a new tab. Finish today's game and your score is added to the leaderboard automatically.</p>
      )}
      <button className="btn w-fit" onClick={open} disabled={busy}>
        <ExternalLink size={16} aria-hidden="true" /> {busy ? "Opening…" : done ? `Open ${game.name}` : `Play ${game.name}`}
      </button>
      {blocked && <p role="status" className="text-sm text-dim">Your browser blocked the new tab. <a className="text-accent underline" href={blocked} target="_blank" rel="noopener noreferrer">Open {game.name}</a> instead.</p>}
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
    </section>
  );
}
