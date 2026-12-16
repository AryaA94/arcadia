import { HoldButton } from "./HoldButton";
import { Swords } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { useFetch } from "../useFetch";
import { useGames } from "../useGames";
import { ErrorNote } from "./Skeleton";

export interface ChallengeRow {
  id: number; game: string; gameName: string; day: string; status: string; direction: "incoming" | "outgoing";
  opponent: { userId: number; name: string }; yourPoints: number | null; theirPoints: number | null; outcome: "won" | "lost" | "tie" | null;
}
interface ChallengeData { incoming: ChallengeRow[]; active: ChallengeRow[]; finished: ChallengeRow[] }

export function useChallenges() {
  return useFetch(() => api<ChallengeData>("/api/challenges"), []);
}

const result = (c: ChallengeRow) =>
  c.status === "expired" ? `Ran out. You ${c.yourPoints ?? "didn't play"}, ${c.opponent.name} ${c.theirPoints ?? "didn't play"}.`
    : `${c.outcome === "won" ? "You won" : c.outcome === "lost" ? "You lost" : "Tied"}, ${c.yourPoints} to ${c.theirPoints}.`;

/** Friendly one-day duels: you and a friend each play a verified game, and the higher verified score that day wins. */
export function ChallengesSection({ data, error, reload }: { data: ChallengeData | null; error: string | null; reload: () => Promise<void> }) {
  const [msg, setMsg] = useState<string | null>(null);
  const act = async (fn: () => Promise<unknown>) => {
    setMsg(null);
    try { await fn(); } catch (e) { setMsg(e instanceof Error ? e.message : "that didn't work"); }
    await reload();
  };
  if (error && !data) return <ErrorNote message={error} retry={reload} />;
  if (!data || (data.incoming.length + data.active.length + data.finished.length === 0 && !msg)) return null;
  return (
    <section aria-label="Challenges" className="flex flex-col gap-2">
      <h2 className="label">Challenges</h2>
      {msg && <p role="alert" className="text-fault">{msg}</p>}
      <ul className="flex flex-col gap-2">
        {data.incoming.map((c) => (
          <li key={c.id} className="card flex flex-wrap items-center gap-3 p-3">
            <Swords size={18} aria-hidden="true" className="text-dim" />
            <span className="min-w-0 flex-1"><strong>{c.opponent.name}</strong> challenged you to {c.gameName}</span>
            <button className="btn" aria-label={`Accept challenge from ${c.opponent.name}`} onClick={() => act(() => api(`/api/challenges/${c.id}/accept`, { method: "POST" }))}>Accept</button>
            <button className="btn btn-quiet" aria-label={`Decline challenge from ${c.opponent.name}`} onClick={() => act(() => api(`/api/challenges/${c.id}/decline`, { method: "POST" }))}>Decline</button>
          </li>
        ))}
        {data.active.map((c) => (
          <li key={c.id} className="card flex flex-wrap items-center gap-3 p-3">
            <Swords size={18} aria-hidden="true" className="text-dim" />
            <span className="min-w-0 flex-1">
              {c.gameName} vs <strong>{c.opponent.name}</strong>
              <span className="block text-sm text-dim">
                {c.status === "pending" ? "Waiting for them to accept." : c.yourPoints !== null ? "You've played. Waiting for them." : "Play today (or tomorrow) to settle it."}
              </span>
            </span>
            {c.direction === "outgoing" && <HoldButton label={`Cancel challenge with ${c.opponent.name}`} onConfirm={() => act(() => api(`/api/challenges/${c.id}`, { method: "DELETE" }))}>Cancel</HoldButton>}
          </li>
        ))}
        {data.finished.map((c) => (
          <li key={c.id} className="card flex flex-wrap items-center gap-3 p-3 text-dim">
            <Swords size={18} aria-hidden="true" />
            <span className="min-w-0 flex-1">{c.gameName} vs <strong className="text-ink">{c.opponent.name}</strong><span className="block text-sm">{result(c)}</span></span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A small picker on a friend's row: choose a verified game, send the challenge. */
export function ChallengeButton({ userId, name, onSent }: { userId: number; name: string; onSent: () => Promise<void> }) {
  const { games } = useGames();
  const options = games.filter((g) => g.verified);
  const [open, setOpen] = useState(false);
  const [game, setGame] = useState("");
  const [err, setErr] = useState<string | null>(null);
  if (options.length === 0) return null;
  const send = async () => {
    setErr(null);
    try {
      await api("/api/challenges", { method: "POST", body: { userId, game: game || options[0].key } });
      setOpen(false);
      await onSent();
    } catch (e) { setErr(e instanceof Error ? e.message : "that didn't work"); }
  };
  if (!open) return <button className="btn btn-quiet" aria-label={`Challenge ${name}`} onClick={() => setOpen(true)}><Swords size={16} aria-hidden="true" /> Challenge</button>;
  return (
    <span className="flex w-full flex-wrap items-center gap-2">
      <label className="sr-only" htmlFor={`ch-${userId}`}>Game to challenge {name} in</label>
      <select id={`ch-${userId}`} className="field !min-h-10 max-w-48" value={game || options[0].key} onChange={(e) => setGame(e.target.value)}>
        {options.map((g) => <option key={g.key} value={g.key}>{g.name}</option>)}
      </select>
      <button className="btn" onClick={send}>Send</button>
      <button className="btn btn-quiet" onClick={() => setOpen(false)}>Never mind</button>
      {err && <span role="alert" className="text-fault">{err}</span>}
    </span>
  );
}
