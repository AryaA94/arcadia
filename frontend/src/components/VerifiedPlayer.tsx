import { Suspense, useEffect, useState, type ComponentType } from "react";
import { api } from "../api";
import type { Game, VerifiedGameProps } from "@hub/types";
import { hasGameUi, loadGameUi } from "../gameUi";
import { useAuth } from "../useAuth";
import { SignInGate } from "./SignIn";

interface Progress { xp: number; unlocked: { id: string; name: string; description: string; xp: number }[] }

export function VerifiedPlayer({ game, onFinished }: { game: Game; onFinished: () => void }) {
  const { user } = useAuth();
  const [view, setView] = useState<unknown>(null);
  const [info, setInfo] = useState<unknown>(null);
  const [done, setDone] = useState(false);
  const [points, setPoints] = useState<number | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [Ui, setUi] = useState<ComponentType<VerifiedGameProps> | null>(null);

  useEffect(() => {
    if (!user) return;
    let live = true;
    setView(null);
    setError(null);
    Promise.all([
      api<{ view: unknown; done: boolean; points: number | null }>(`/api/games/${game.key}/play`),
      api<unknown>(`/api/games/${game.key}/info`),
      loadGameUi(game.key),
    ])
      .then(([play, inf, ui]) => {
        if (!live) return;
        setView(play.view);
        setDone(play.done);
        setPoints(play.points);
        setInfo(inf && Object.keys(inf as object).length ? inf : null);
        setUi(() => ui);
      })
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [game.key, user]);

  if (!user) return <SignInGate why="Verified games are scored by the server, so you need an account for your score to count." />;
  if (!hasGameUi(game.key)) return <p className="card p-4 text-fault">{game.name} has no screen yet: add games/{game.key}/ui/index.tsx.</p>;
  if (error && view === null) return <p className="card p-4 text-fault">{error}</p>;
  if (view === null || !Ui) return <p className="text-dim">Loading…</p>;

  const act = async (action: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ view: unknown; done: boolean; points: number | null; progress?: Progress }>(`/api/games/${game.key}/act`, { method: "POST", body: { action } });
      setView(r.view);
      setDone(r.done);
      setPoints(r.points);
      setProgress(r.progress ?? null);
      if (r.done) onFinished();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "that move didn't work";
      setError(msg);
      throw e;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <Suspense fallback={null}>
        <Ui game={game} view={view} info={info} busy={busy} act={act} />
      </Suspense>
      {error && <p role="alert" className="text-fault">{error}</p>}
      {done && points !== null && (
        <section className="card flex flex-wrap items-center gap-4 !border-ok/60 p-4" aria-live="polite">
          <span className="num text-5xl text-ok" data-testid="result-points">{points}</span>
          <div>
            <p className="font-medium">out of 100</p>
            <p className="text-sm text-dim">Verified by the server. This counts in your leagues.</p>
          </div>
        </section>
      )}
      {done && progress && (progress.xp > 0 || progress.unlocked.length > 0) && (
        <section className="card p-4" aria-live="polite" aria-label="Progress earned">
          <p className="font-medium">+{progress.xp} XP</p>
          {progress.unlocked.map((u) => <p key={u.id} className="text-sm text-ok">Achievement unlocked: <strong>{u.name}</strong> <span className="text-dim">({u.description})</span></p>)}
        </section>
      )}
    </div>
  );
}
