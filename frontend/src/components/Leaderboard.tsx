import { useEffect, useState } from "react";
import { api } from "../api";
import { useAuth } from "../useAuth";
import { useFetch } from "../useFetch";
import { Avatar } from "./Avatar";
import { ErrorNote, Skeleton } from "./Skeleton";

interface BoardDef { id: string; label: string; metric: string; unit: string; higherIsBetter: boolean; periods: string[] }
interface BoardList { verified: boolean; note: string | null; boards: BoardDef[] }
interface Row { rank: number; userId: number; name: string; picture: string | null; value: number; plays: number; isYou: boolean }
interface BoardPage { items: Row[]; total: number; page: number; pages: number; you: { rank: number; value: number; plays: number } | null; signedIn: boolean; period: string; verified: boolean }

const PERIODS: [string, string][] = [["today", "Today"], ["week", "This week"], ["month", "This month"], ["all", "All time"]];

export function formatValue(v: number, unit: string): string {
  const n = Number.isInteger(v) ? String(v) : v.toFixed(1);
  if (unit === "%") return `${n}%`;
  if (unit === "days") return `${n} ${v === 1 ? "day" : "days"}`;
  if (unit === "guesses") return `${n} guesses`;
  if (unit === "plays") return `${n} ${v === 1 ? "play" : "plays"}`;
  return n;
}

/** A game's leaderboards. Everything shown is computed by the server from stored results. */
export function Leaderboard({ gameKey }: { gameKey: string }) {
  const { user } = useAuth();
  const defs = useFetch(() => api<BoardList>(`/api/games/${gameKey}/leaderboards`), [gameKey]);
  const [boardId, setBoardId] = useState<string | null>(null);
  const [period, setPeriod] = useState("all");
  const [scope, setScope] = useState<"everyone" | "friends">("everyone");
  const [page, setPage] = useState(1);
  const board = defs.data?.boards.find((b) => b.id === boardId) ?? defs.data?.boards[0];
  useEffect(() => setPage(1), [boardId, period, scope]);
  const effectivePeriod = board && !board.periods.includes(period) ? "all" : period;
  const rows = useFetch(
    board ? () => api<BoardPage>(`/api/games/${gameKey}/leaderboard?board=${board.id}&period=${effectivePeriod}&scope=${scope}&page=${page}&limit=10`) : null,
    [gameKey, board?.id, effectivePeriod, scope, page, user?.id ?? 0],
  );

  if (defs.loading && !defs.data) return <Skeleton className="h-40 w-full" />;
  if (defs.error) return <ErrorNote message={defs.error} retry={defs.reload} />;
  if (!defs.data || !board) return null;
  const data = rows.data;
  const tab = (on: boolean) => `min-h-9 rounded-md px-3 text-sm font-medium ${on ? "bg-white text-bg" : "text-dim hover:text-ink"}`;
  return (
    <section aria-label="Leaderboard" className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">Leaderboard</h2>
      {defs.data.note && <p className="card p-3 text-sm text-amber">{defs.data.note} Treat these as for fun.</p>}
      <div className="flex flex-wrap items-center gap-3">
        {defs.data.boards.length > 1 && (
          <label className="flex items-center gap-2 text-sm text-dim">Ranked by
            <select className="field !min-h-10 !w-auto" value={board.id} onChange={(e) => setBoardId(e.target.value)}>
              {defs.data.boards.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
            </select>
          </label>
        )}
        <div role="tablist" aria-label="Period" className="inline-flex rounded-lg bg-raised p-1">
          {PERIODS.filter(([p]) => board.periods.includes(p)).map(([p, label]) => (
            <button key={p} role="tab" aria-selected={effectivePeriod === p} className={tab(effectivePeriod === p)} onClick={() => setPeriod(p)}>{label}</button>
          ))}
        </div>
        <div role="tablist" aria-label="Who" className="inline-flex rounded-lg bg-raised p-1">
          {(["everyone", "friends"] as const).map((s) => (
            <button key={s} role="tab" aria-selected={scope === s} className={tab(scope === s)} onClick={() => setScope(s)}>{s === "everyone" ? "Everyone" : "Friends"}</button>
          ))}
        </div>
      </div>

      {rows.error && !data && <ErrorNote message={rows.error} retry={rows.reload} />}
      {rows.loading && !data && <Skeleton className="h-48 w-full" />}
      {data && data.items.length === 0 && (
        <p className="card p-4 text-dim">
          {scope === "friends" ? "None of your friends have a result here yet." : effectivePeriod === "all" ? "Nobody has a result on this board yet." : "Nobody has a result for this period yet."}
          {board.metric !== "best" && board.metric !== "total" && board.metric !== "plays" && " Some boards need a few plays before anyone is ranked."}
        </p>
      )}
      {data && data.items.length > 0 && (
        <ol className="flex flex-col gap-1.5">
          {data.items.map((r) => (
            <li key={r.userId} className={`card flex items-center gap-3 p-2.5 ${r.isYou ? "ring-1 ring-accent" : ""}`}>
              <span className="num w-8 text-center text-lg" aria-label={`Rank ${r.rank}`}>{r.rank}</span>
              <Avatar name={r.name} picture={r.picture} size={30} />
              <span className="min-w-0 flex-1 truncate font-medium">{r.name}{r.isYou && <span className="ml-2 text-xs text-dim">you</span>}</span>
              <span className="text-xs text-dim">{r.plays} {r.plays === 1 ? "play" : "plays"}</span>
              <span className="num w-24 text-right text-lg">{formatValue(r.value, board.unit)}</span>
            </li>
          ))}
        </ol>
      )}
      {data && data.you && !data.items.some((r) => r.isYou) && (
        <p className="card p-3 text-sm">Your place: <strong>#{data.you.rank}</strong> with {formatValue(data.you.value, board.unit)}.</p>
      )}
      {data && !data.signedIn && <p className="text-sm text-dim">Sign in to appear on leaderboards. Guests aren't listed.</p>}
      {data && data.signedIn && !data.you && data.items.length > 0 && <p className="text-sm text-dim">You aren't on this board yet.</p>}
      {data && data.pages > 1 && (
        <div className="flex items-center justify-between gap-3 text-sm text-dim">
          <span>{data.total} ranked</span>
          <div className="flex items-center gap-2">
            <button className="btn btn-quiet" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
            <span>Page {data.page} of {data.pages}</span>
            <button className="btn btn-quiet" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Next</button>
          </div>
        </div>
      )}
    </section>
  );
}
