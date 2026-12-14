import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { SignIn } from "../components/SignIn";
import { useAuth } from "../useAuth";
import { useFetch } from "../useFetch";

interface Page<T> { items: T[]; total: number; page: number; pages: number }
interface Overview { users: number; guests: number; suspended: number; scoresLast7Days: number; invalidatedScores: number; openReports: number }
interface AdminUser { id: number; name: string | null; email: string; isAdmin: boolean; suspended: boolean; banReason: string | null; joined: string; lastSeen: string }
interface AdminReport { id: number; targetType: string; targetId: number; target: { name: string | null; suspended?: boolean }; reason: string; note: string | null; status: string; reporter: string | null; created: string; handlerNote: string | null }
interface AdminScore { id: number; userId: number; player: string; game: string; playedOn: string; raw: number; points: number; verified: boolean; invalidated: boolean; invalidatedReason: string | null }
interface AuditRow { id: number; at: string; actor: string | null; action: string; targetType: string | null; targetId: number | null; details: Record<string, unknown> }

interface AdminGame { key: string; name: string; type: string; cadence: string; enabled: boolean; featured: boolean; featuredOverride: boolean | null; manifestFeatured: boolean; plays: number; plays7: number; plays30: number; players: number; launches30: number; favorites: number }

const TABS = ["Reports", "Users", "Scores", "Games", "Audit"] as const;
type Tab = (typeof TABS)[number];
const day = (iso: string) => iso.slice(0, 10);

/** Runs an admin action. A "reauth_required" answer means the sign-in is too old for a sensitive action. */
function useAction(reload: () => Promise<void>) {
  const [error, setError] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      setNeedsSignIn(false);
      await reload();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "that didn't work";
      if (msg === "reauth_required") setNeedsSignIn(true);
      else setError(msg);
    }
  };
  return { run, error, needsSignIn };
}

function Reauth() {
  return (
    <div role="alert" className="card flex flex-col gap-3 p-4">
      <p>For safety, sign in again to confirm this change, then repeat it.</p>
      <SignIn />
    </div>
  );
}

function Pager<T>({ page, setPage, data }: { page: number; setPage: (n: number) => void; data: Page<T> }) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm text-dim">
      <span>{data.total} total</span>
      <div className="flex items-center gap-2">
        <button className="btn btn-quiet" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {data.page} of {data.pages}</span>
        <button className="btn btn-quiet" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Next</button>
      </div>
    </div>
  );
}

function ReasonButton({ label, onSubmit, danger }: { label: string; onSubmit: (reason: string) => void; danger?: boolean }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  if (!open) return <button className={`btn btn-quiet ${danger ? "text-fault" : ""}`} onClick={() => setOpen(true)}>{label}</button>;
  return (
    <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); onSubmit(reason.trim()); setOpen(false); setReason(""); }}>
      <input className="field" aria-label={`Reason to ${label.toLowerCase()}`} placeholder="Reason (required)" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
      <button className="btn" type="submit" disabled={reason.trim().length < 3}>Confirm</button>
      <button className="btn btn-quiet" type="button" onClick={() => setOpen(false)}>Cancel</button>
    </form>
  );
}

function Reports() {
  const [status, setStatus] = useState("open");
  const [page, setPage] = useState(1);
  const { data, reload, error } = useFetch(() => api<Page<AdminReport>>(`/api/admin/reports?status=${status}&page=${page}`), [status, page]);
  const act = useAction(reload);
  return (
    <section className="flex flex-col gap-3" aria-label="Reports">
      <div role="tablist" aria-label="Report status" className="inline-flex w-fit rounded-lg bg-raised p-1">
        {["open", "actioned", "dismissed"].map((s) => (
          <button key={s} role="tab" aria-selected={status === s} onClick={() => { setStatus(s); setPage(1); }}
            className={`min-h-9 rounded-md px-4 text-sm font-medium capitalize ${status === s ? "bg-white text-bg" : "text-dim hover:text-ink"}`}>{s}</button>
        ))}
      </div>
      {error && <p className="text-fault">{error}</p>}
      {data && data.items.length === 0 && <p className="text-dim">Nothing {status === "open" ? "waiting" : status}.</p>}
      <ul className="flex flex-col gap-2">
        {data?.items.map((r) => (
          <li key={r.id} className="card flex flex-col gap-2 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="chip chip-unverified">{r.reason.replace("_", " ")}</span>
              <span className="font-medium">{r.targetType === "user" ? "Player" : "League"}: {r.target.name ?? "(deleted)"}</span>
              {r.target.suspended && <span className="text-sm text-fault">suspended</span>}
              <span className="ml-auto text-sm text-dim">{day(r.created)} · from {r.reporter ?? "a deleted account"}</span>
            </div>
            {r.note && <p className="text-sm">“{r.note}”</p>}
            {r.status === "open" ? (
              <div className="flex flex-wrap gap-2">
                <button className="btn" onClick={() => act.run(() => api(`/api/admin/reports/${r.id}/resolve`, { method: "POST", body: { status: "actioned" } }))}>Mark actioned</button>
                <button className="btn btn-quiet" onClick={() => act.run(() => api(`/api/admin/reports/${r.id}/resolve`, { method: "POST", body: { status: "dismissed" } }))}>Dismiss</button>
                {r.targetType === "user" && (
                  <ReasonButton danger label="Suspend player" onSubmit={(reason) => act.run(() => api(`/api/admin/users/${r.targetId}/ban`, { method: "POST", body: { reason } }))} />
                )}
              </div>
            ) : <p className="text-sm text-dim">{r.status}{r.handlerNote ? `: ${r.handlerNote}` : ""}</p>}
          </li>
        ))}
      </ul>
      {act.needsSignIn && <Reauth />}
      {act.error && <p role="alert" className="text-fault">{act.error}</p>}
      {data && <Pager page={page} setPage={setPage} data={data} />}
    </section>
  );
}

function Users() {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const { data, reload, error } = useFetch(() => api<Page<AdminUser>>(`/api/admin/users?q=${encodeURIComponent(q)}&page=${page}`), [q, page]);
  const act = useAction(reload);
  return (
    <section className="flex flex-col gap-3" aria-label="Users">
      <input className="field max-w-sm" aria-label="Search users" placeholder="Search name or email" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
      {error && <p className="text-fault">{error}</p>}
      {data && data.items.length === 0 && <p className="text-dim">No one matches.</p>}
      <ul className="flex flex-col gap-2">
        {data?.items.map((u) => (
          <li key={u.id} className="card flex flex-wrap items-center gap-3 p-3">
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{u.name ?? "(no name)"} {u.isAdmin && <span className="chip chip-verified">admin</span>} {u.suspended && <span className="text-sm text-fault">suspended</span>}</p>
              <p className="truncate text-sm text-dim">{u.email} · joined {day(u.joined)}{u.banReason ? ` · ${u.banReason}` : ""}</p>
            </div>
            {!u.isAdmin && (u.suspended
              ? <button className="btn btn-quiet" onClick={() => act.run(() => api(`/api/admin/users/${u.id}/unban`, { method: "POST" }))}>Restore</button>
              : <ReasonButton danger label="Suspend" onSubmit={(reason) => act.run(() => api(`/api/admin/users/${u.id}/ban`, { method: "POST", body: { reason } }))} />)}
            {!u.isAdmin && <button className="btn btn-quiet" onClick={() => act.run(() => api(`/api/admin/users/${u.id}/sign-out`, { method: "POST" }))}>Sign out everywhere</button>}
          </li>
        ))}
      </ul>
      {act.needsSignIn && <Reauth />}
      {act.error && <p role="alert" className="text-fault">{act.error}</p>}
      {data && <Pager page={page} setPage={setPage} data={data} />}
    </section>
  );
}

function Scores() {
  const [page, setPage] = useState(1);
  const { data, reload, error } = useFetch(() => api<Page<AdminScore>>(`/api/admin/scores?page=${page}`), [page]);
  const act = useAction(reload);
  return (
    <section className="flex flex-col gap-3" aria-label="Scores">
      {error && <p className="text-fault">{error}</p>}
      {data && data.items.length === 0 && <p className="text-dim">No scores yet.</p>}
      <ul className="flex flex-col gap-2">
        {data?.items.map((s) => (
          <li key={s.id} className={`card flex flex-wrap items-center gap-3 p-3 ${s.invalidated ? "opacity-60" : ""}`}>
            <span className="min-w-0 flex-1 truncate"><strong>{s.player}</strong> · {s.game} · {s.playedOn}</span>
            <span className={s.verified ? "text-ok" : "text-amber"}>{s.verified ? "verified" : "unverified"}</span>
            <span className="num w-12 text-right text-xl">{s.points}</span>
            {s.invalidated
              ? <button className="btn btn-quiet" onClick={() => act.run(() => api(`/api/admin/scores/${s.id}/restore`, { method: "POST" }))}>Restore</button>
              : <ReasonButton danger label="Invalidate" onSubmit={(reason) => act.run(() => api(`/api/admin/scores/${s.id}/invalidate`, { method: "POST", body: { reason } }))} />}
            {s.invalidatedReason && <span className="w-full text-sm text-dim">Invalidated: {s.invalidatedReason}</span>}
          </li>
        ))}
      </ul>
      {act.needsSignIn && <Reauth />}
      {act.error && <p role="alert" className="text-fault">{act.error}</p>}
      {data && <Pager page={page} setPage={setPage} data={data} />}
    </section>
  );
}

function Games() {
  const { data, reload, error } = useFetch(() => api<{ items: AdminGame[]; errors: Record<string, string> }>("/api/admin/games"), []);
  const act = useAction(reload);
  const patch = (key: string, body: Record<string, unknown>) => act.run(() => api(`/api/admin/games/${key}`, { method: "PATCH", body }));
  return (
    <section className="flex flex-col gap-3" aria-label="Games">
      <p className="text-sm text-dim">Names, art and descriptions come from each game's folder in the repository. Here you can hide a game from players or pin it to the store's carousel. Hidden games keep their scores.</p>
      {error && <p className="text-fault">{error}</p>}
      {data && Object.keys(data.errors).length > 0 && (
        <div role="alert" className="card p-3 text-sm text-amber">Skipped games: {Object.entries(data.errors).map(([k, v]) => `${k} (${v})`).join("; ")}</div>
      )}
      <ul className="flex flex-col gap-2">
        {data?.items.map((g) => (
          <li key={g.key} className={`card flex flex-wrap items-center gap-3 p-3 ${g.enabled ? "" : "opacity-70"}`}>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{g.name} <span className="text-sm font-normal text-dim">{g.key} · {g.type} · {g.cadence}</span> {!g.enabled && <span className="text-sm text-fault">hidden</span>}</p>
              <p className="text-sm text-dim">
                {g.plays} finished plays ({g.plays7} in 7 days, {g.plays30} in 30) · {g.players} players · {g.launches30} opens in 30 days · {g.favorites} favorites
              </p>
            </div>
            <button className="btn btn-quiet" aria-pressed={g.featured} onClick={() => patch(g.key, { featured: !g.featured })}>{g.featured ? "Unpin from carousel" : "Pin to carousel"}</button>
            {g.featuredOverride !== null && <button className="btn btn-quiet" onClick={() => patch(g.key, { clearFeatured: true })}>Use manifest ({g.manifestFeatured ? "pinned" : "not pinned"})</button>}
            <button className={`btn btn-quiet ${g.enabled ? "text-fault" : ""}`} onClick={() => patch(g.key, { enabled: !g.enabled })}>{g.enabled ? "Hide from players" : "Show to players"}</button>
          </li>
        ))}
      </ul>
      {act.error && <p role="alert" className="text-fault">{act.error}</p>}
    </section>
  );
}

function Audit() {
  const [page, setPage] = useState(1);
  const { data, error } = useFetch(() => api<Page<AuditRow>>(`/api/admin/audit?page=${page}`), [page]);
  return (
    <section className="flex flex-col gap-3" aria-label="Audit log">
      {error && <p className="text-fault">{error}</p>}
      {data && data.items.length === 0 && <p className="text-dim">Nothing has been logged yet.</p>}
      <ul className="flex flex-col gap-2">
        {data?.items.map((a) => (
          <li key={a.id} className="card flex flex-wrap items-center gap-3 p-3 text-sm">
            <span className="text-dim">{a.at.slice(0, 16).replace("T", " ")}</span>
            <strong>{a.action}</strong>
            <span>{a.actor ?? "system"}</span>
            <span className="text-dim">{a.targetType} {a.targetId}</span>
            {Object.keys(a.details).length > 0 && <code className="text-dim">{JSON.stringify(a.details)}</code>}
          </li>
        ))}
      </ul>
      {data && <Pager page={page} setPage={setPage} data={data} />}
    </section>
  );
}

export function Admin() {
  const { user, ready } = useAuth();
  const [tab, setTab] = useState<Tab>("Reports");
  const overview = useFetch(user?.isAdmin ? () => api<Overview>("/api/admin/overview") : null, [user?.id]);
  if (!ready) return <p className="text-dim">Loading…</p>;
  // The server checks every request. This only decides what to show.
  if (!user?.isAdmin) {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="page-title">Admin</h1>
        <p className="text-dim">This area is for administrators.</p>
        <Link to="/" className="btn w-fit no-underline">Back to the store</Link>
      </div>
    );
  }
  const o = overview.data;
  return (
    <div className="flex flex-col gap-6">
      <header>
        <p className="label">Administrators only · actions are logged</p>
        <h1 className="page-title">Admin</h1>
      </header>
      {o && (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {([["Players", o.users], ["Guests", o.guests], ["Suspended", o.suspended], ["Scores (7 days)", o.scoresLast7Days], ["Invalidated", o.invalidatedScores], ["Open reports", o.openReports]] as const).map(([label, n]) => (
            <div key={label} className="card p-3"><dt className="label">{label}</dt><dd className="num text-3xl">{n}</dd></div>
          ))}
        </dl>
      )}
      <div role="tablist" aria-label="Admin sections" className="inline-flex w-fit rounded-lg bg-raised p-1">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
            className={`min-h-9 rounded-md px-4 text-sm font-medium ${tab === t ? "bg-white text-bg" : "text-dim hover:text-ink"}`}>{t}</button>
        ))}
      </div>
      {tab === "Reports" && <Reports />}
      {tab === "Users" && <Users />}
      {tab === "Scores" && <Scores />}
      {tab === "Games" && <Games />}
      {tab === "Audit" && <Audit />}
    </div>
  );
}
