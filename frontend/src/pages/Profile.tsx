import { Link } from "react-router-dom";
import { api } from "../api";
import { AccountSection } from "../components/AccountSection";
import { Avatar } from "../components/Avatar";
import { ProgressCard } from "../components/Progress";
import { InstallCard } from "../components/InstallCard";
import { ScopeTrace, type TracePoint } from "../components/ScopeTrace";
import { GuestCard, SignIn } from "../components/SignIn";
import { VerifiedBadge } from "../components/GameCard";
import { useAuth } from "../useAuth";
import { ErrorNote, Skeleton } from "../components/Skeleton";
import { useFetch } from "../useFetch";
import { useGames } from "../useGames";

interface ScoreRow { id: number; game: string; playedOn: string; raw: number; points: number; verified: boolean }
interface Stats { games: { game: string; verified: boolean; plays: number; best: number; average: number }[]; verifiedPlays: number }

export function Profile() {
  const { user, signOut } = useAuth();
  const { games } = useGames();
  const scores = useFetch(user ? () => api<ScoreRow[]>("/api/me/scores?limit=60") : null, [user?.id]);
  const stats = useFetch(user ? () => api<Stats>("/api/me/stats") : null, [user?.id]);
  const nameOf = (key: string) => games.find((g) => g.key === key)?.name ?? key;

  if (!user) {
    return (
      <div className="flex max-w-xl flex-col gap-4">
        <h1 className="page-title">Profile</h1>
        <p className="text-dim">Sign in to keep your scores, join leagues and add friends.</p>
        <SignIn />
      </div>
    );
  }

  const rows = scores.data ?? [];
  const trace: TracePoint[] = [...rows].reverse().map((r) => ({ points: r.points, verified: r.verified }));

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <Avatar name={user.name ?? user.email ?? "Guest"} picture={user.picture} size={64} />
          <div>
            <h1 className="page-title">{user.name ?? "Profile"}</h1>
            <p className="text-sm text-dim">{user.isGuest ? "Guest, saved on this device" : user.email}</p>
          </div>
        </div>
        <div className="flex gap-2">
          {user.isAdmin && <Link to="/admin" className="btn btn-quiet no-underline">Admin</Link>}
          {!user.isGuest && <button className="btn btn-quiet" onClick={() => void signOut()}>Sign out</button>}
        </div>
      </header>

      {user.isGuest && <GuestCard />}
      <InstallCard />
      <ProgressCard />

      <section className="card p-4" aria-label="Score trace">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="label">Last {rows.length || 60} scores, out of 100</h2>
          <div className="flex gap-3 text-xs">
            <span className="flex items-center gap-2 text-ok"><svg width="22" height="6" aria-hidden="true"><line x1="0" y1="3" x2="22" y2="3" stroke="currentColor" strokeWidth="2" /></svg>Verified</span>
            <span className="flex items-center gap-2 text-amber"><svg width="22" height="6" aria-hidden="true"><line x1="0" y1="3" x2="22" y2="3" stroke="currentColor" strokeWidth="2" strokeDasharray="4 3" /></svg>Unverified</span>
          </div>
        </div>
        {scores.error && !scores.data ? <ErrorNote message={scores.error} retry={scores.reload} />
          : scores.loading && !scores.data ? <Skeleton className="h-28 w-full" />
          : <ScopeTrace series={trace} />}
        {rows.length === 0 && !scores.loading && !scores.error && <p className="mt-2 text-sm text-dim">Play a game and your scores draw here.</p>}
      </section>

      {stats.data && stats.data.games.length > 0 && (
        <section aria-label="By game">
          <h2 className="label mb-2">By game</h2>
          <div className="overflow-x-auto">
            <table className="card w-full text-left text-xs sm:text-sm">
              <thead className="text-dim">
                <tr><th className="p-2 font-normal sm:p-3">Game</th><th className="p-2 font-normal sm:p-3">Type</th><th className="p-2 font-normal sm:p-3">Plays</th><th className="p-2 font-normal sm:p-3">Best</th><th className="p-2 font-normal sm:p-3">Avg</th></tr>
              </thead>
              <tbody>
                {stats.data.games.map((g) => (
                  <tr key={`${g.game}-${g.verified}`} className="border-t border-line">
                    <td className="p-2 sm:p-3">{nameOf(g.game)}</td>
                    <td className="p-2 sm:p-3"><VerifiedBadge verified={g.verified} /></td>
                    <td className="p-2 sm:p-3">{g.plays}</td>
                    <td className="p-2 sm:p-3">{g.best}</td>
                    <td className="p-2 sm:p-3">{g.average}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <AccountSection />

      {rows.length > 0 && (
        <section aria-label="Recent scores">
          <h2 className="label mb-2">Recent</h2>
          <ul className="flex flex-col gap-2">
            {rows.slice(0, 15).map((r) => (
              <li key={r.id} className="card flex items-center gap-3 p-3">
                <span className="min-w-0 flex-1 truncate">{nameOf(r.game)}</span>
                <span className="hidden text-sm text-dim sm:inline">{r.playedOn}</span>
                <VerifiedBadge verified={r.verified} />
                <span className={`num w-12 text-right text-2xl ${r.verified ? "text-ink" : "text-amber"}`}>{r.points}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
