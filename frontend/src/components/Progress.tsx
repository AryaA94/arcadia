import { Award, Lock } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../useAuth";
import { useFetch } from "../useFetch";
import { ErrorNote, Skeleton } from "./Skeleton";

export interface Achievement { id: string; name: string; description: string; xp: number; game: string | null; gameName: string | null; earned: boolean; earnedAt: string | null }
interface ProgressData { eligible: boolean; xp: number; level: number; levelStartXp: number; nextLevelXp: number; achievements: Achievement[]; earned: number; total: number }

/** Level, XP and achievements. All of it is computed by the server from verified results; this page only shows it. */
export function ProgressCard() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useFetch(user ? () => api<ProgressData>("/api/me/progress") : null, [user?.id ?? 0]);
  if (!user) return null;
  if (loading && !data) return <Skeleton className="h-40 w-full" />;
  if (error && !data) return <ErrorNote message={error} retry={reload} />;
  if (!data) return null;
  if (!data.eligible) {
    return <section aria-label="Progress" className="card p-4"><h2 className="label">Level and achievements</h2><p className="mt-2 text-dim">Sign in to earn XP and achievements. What you've already played as a guest counts from the moment you do.</p></section>;
  }
  const span = data.nextLevelXp - data.levelStartXp;
  const pct = Math.min(100, Math.round(((data.xp - data.levelStartXp) / span) * 100));
  return (
    <section aria-label="Progress" className="card flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="label">Level</h2>
          <p className="num text-4xl" data-testid="level">{data.level}</p>
        </div>
        <div className="min-w-48 flex-1">
          <div className="mb-1 flex justify-between text-xs text-dim"><span>{data.xp} XP</span><span>{data.nextLevelXp - data.xp} XP to level {data.level + 1}</span></div>
          <div role="progressbar" aria-label="Progress to the next level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="h-2.5 overflow-hidden rounded-full bg-raised">
            <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
          </div>
        </div>
      </div>
      <p className="text-xs text-dim">XP comes only from verified games: 10 to 30 per finished game, plus a bonus for each achievement. Browser games are unverified and earn none.</p>
      <div>
        <h3 className="mb-2 text-sm font-semibold">Achievements <span className="text-dim">{data.earned} of {data.total}</span></h3>
        <AchievementList items={data.achievements} />
      </div>
    </section>
  );
}

export function AchievementList({ items }: { items: Achievement[] }) {
  if (items.length === 0) return <p className="text-sm text-dim">No achievements to earn here yet.</p>;
  return (
    <ul className="grid gap-2 sm:grid-cols-2">
      {items.map((a) => (
        <li key={a.id} className={`flex items-start gap-3 rounded-lg border p-3 ${a.earned ? "border-ok/50 bg-ok/5" : "border-line opacity-70"}`}>
          {a.earned ? <Award size={20} aria-hidden="true" className="mt-0.5 shrink-0 text-ok" /> : <Lock size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-dim" />}
          <div className="min-w-0">
            <p className="font-medium">{a.name} <span className="sr-only">{a.earned ? "(earned)" : "(locked)"}</span></p>
            <p className="text-sm text-dim">{a.description}</p>
            <p className="mt-0.5 text-xs text-dim">{a.gameName ?? "Any game"} · {a.xp} XP{a.earnedAt ? ` · earned ${a.earnedAt.slice(0, 10)}` : ""}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}
