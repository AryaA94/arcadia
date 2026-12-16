import { Copy, LogOut, Plus } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { Avatar } from "../components/Avatar";
import { ReportButton } from "../components/ReportButton";
import { SignInGate } from "../components/SignIn";
import { useAuth } from "../useAuth";
import { useFetch } from "../useFetch";
import { CompeteTabs } from "../components/CompeteTabs";
import { ErrorNote, ListSkeleton } from "../components/Skeleton";

interface LeagueSummary { id: number; name: string; code: string; members: number; isOwner: boolean }
interface Row { userId: number; name: string; picture: string | null; points: number; plays: number; rank: number; isYou: boolean }
interface Detail { id: number; name: string; code: string; period: string; since: string | null; standings: Row[] }
type Period = "today" | "week" | "all";
const PERIODS: { id: Period; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "week", label: "This week" },
  { id: "all", label: "All time" },
];
const MEDAL: Record<number, string> = { 1: "bg-amber/20 text-amber", 2: "bg-white/15 text-ink", 3: "bg-[#b5703a]/25 text-[#d99b66]" };

function Standings({ id, onLeave }: { id: number; onLeave: () => void }) {
  const [period, setPeriod] = useState<Period>("week");
  const { data, error, reload } = useFetch(() => api<Detail>(`/api/leagues/${id}?period=${period}`), [id, period]);
  const [copied, setCopied] = useState(false);
  if (error && !data) return <ErrorNote message={error} retry={reload} />;
  if (!data) return <ListSkeleton rows={4} label="Loading standings" />;
  const top = Math.max(1, ...data.standings.map((r) => r.points));
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Period" className="inline-flex rounded-lg bg-raised p-1">
          {PERIODS.map((p) => (
            <button key={p.id} role="tab" aria-selected={period === p.id} onClick={() => setPeriod(p.id)}
              className={`min-h-9 rounded-md px-4 text-sm font-medium ${period === p.id ? "bg-white text-bg" : "text-dim hover:text-ink"}`}>
              {p.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <button className="btn btn-quiet" aria-label="Copy invite code" onClick={() => { void navigator.clipboard?.writeText(data.code); setCopied(true); }}>
            <Copy size={16} aria-hidden="true" /> {copied ? "Copied" : `Invite code ${data.code}`}
          </button>
          <ReportButton targetType="league" targetId={id} name={data.name} />
          <button className="btn btn-quiet" aria-label={`Leave ${data.name}`} onClick={async () => { await api(`/api/leagues/${id}/leave`, { method: "POST" }); onLeave(); }}>
            <LogOut size={16} aria-hidden="true" /> Leave
          </button>
        </div>
      </div>
      <ol className="flex flex-col gap-2">
        {data.standings.map((r) => (
          <li key={r.userId} className={`card relative flex flex-wrap items-center gap-3 overflow-hidden p-3 ${r.isYou ? "!border-white/60" : ""}`}>
            <div className="absolute inset-y-0 left-0 bg-white/[0.06]" style={{ width: `${(r.points / top) * 100}%` }} aria-hidden="true" />
            <span className={`num relative inline-flex size-8 shrink-0 items-center justify-center rounded-full text-sm ${MEDAL[r.rank] ?? "text-dim"}`}>{r.rank}</span>
            <Avatar name={r.name} picture={r.picture} size={36} />
            <span className="relative min-w-0 flex-1 truncate font-medium">{r.name}{r.isYou && <span className="font-normal text-dim"> (you)</span>}</span>
            <span className="relative hidden text-sm text-dim sm:inline">{r.plays} {r.plays === 1 ? "result" : "results"}</span>
            <span className="num relative w-16 text-right text-2xl" data-testid="league-points">{r.points}</span>
            {!r.isYou && <span className="relative"><ReportButton targetType="user" targetId={r.userId} name={r.name} /></span>}
          </li>
        ))}
      </ol>
      <p className="text-sm text-dim">
        Points are each game's score out of 100, using the best verified score per game per day. Unverified browser-game scores never count.
      </p>
    </section>
  );
}

export function League() {
  const { user } = useAuth();
  const member = user !== null && !user.isGuest;
  const leagues = useFetch(member ? () => api<LeagueSummary[]>("/api/leagues") : null, [user?.id]);
  const [selected, setSelected] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);

  if (!member) return <SignInGate title={user ? "Create a free account" : "Sign in"} why={user ? "Leagues need an account. Sign in and the games you've played as a guest come with you." : "Sign in to create or join a league."} />;
  const list = leagues.data ?? [];
  const current = list.find((l) => l.id === selected) ?? list[0];

  const run = async (fn: () => Promise<{ id?: number }>) => {
    setErr(null);
    try {
      const r = await fn();
      await leagues.reload();
      if (r.id) setSelected(r.id);
      setName("");
      setCode("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "that didn't work");
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="label">Verified scores only</p>
          <h1 className="page-title">League</h1>
        </div>
        <CompeteTabs />
      </header>

      {list.length > 0 && (
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Your leagues">
          {list.map((l) => (
            <button key={l.id} role="tab" aria-selected={current?.id === l.id} onClick={() => setSelected(l.id)}
              className={`min-h-10 rounded-md px-4 text-sm font-medium ${current?.id === l.id ? "bg-white text-bg" : "bg-raised text-dim hover:text-ink"}`}>
              {l.name} <span className="opacity-70">· {l.members}</span>
            </button>
          ))}
        </div>
      )}

      {current ? (
        <Standings key={current.id} id={current.id} onLeave={() => { setSelected(null); void leagues.reload(); }} />
      ) : (
        leagues.error ? <ErrorNote message={leagues.error} retry={leagues.reload} />
          : leagues.loading ? <ListSkeleton rows={3} label="Loading leagues" />
          : <p className="text-dim">You're not in a league yet. Create one, or join with a code from a friend.</p>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <form className="card flex flex-col gap-3 p-4" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void run(() => api("/api/leagues", { method: "POST", body: { name } })); }}>
          <label htmlFor="league-name" className="label">New league</label>
          <input id="league-name" className="field" placeholder="League name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn" type="submit" disabled={!name.trim()}><Plus size={16} aria-hidden="true" />Create league</button>
        </form>
        <form className="card flex flex-col gap-3 p-4" onSubmit={(e) => { e.preventDefault(); if (code.trim()) void run(() => api("/api/leagues/join", { method: "POST", body: { code } })); }}>
          <label htmlFor="league-code" className="label">Join with a code</label>
          <input id="league-code" className="field uppercase" placeholder="Invite code" maxLength={8} value={code} aria-describedby="league-code-hint" onChange={(e) => setCode(e.target.value)} />
          {code.trim().length > 0 && code.trim().length < 4 && <p id="league-code-hint" className="text-sm text-dim">An invite code has at least 4 characters.</p>}
          <button className="btn btn-quiet" type="submit" disabled={code.trim().length < 4}>Join league</button>
        </form>
      </div>
      {err && <p role="alert" className="text-fault">{err}</p>}
    </div>
  );
}
