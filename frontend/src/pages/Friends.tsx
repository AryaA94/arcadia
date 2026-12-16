import { Ban, Check, Copy, X } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { ActivityFeed } from "../components/ActivityFeed";
import { HoldButton } from "../components/HoldButton";
import { Avatar } from "../components/Avatar";
import { ChallengeButton, ChallengesSection, useChallenges } from "../components/Challenges";
import { ReportButton } from "../components/ReportButton";
import { SharingToggle } from "../components/SharingToggle";
import { SignInGate } from "../components/SignIn";
import { CompeteTabs } from "../components/CompeteTabs";
import { ErrorNote, ListSkeleton } from "../components/Skeleton";
import { useAuth } from "../useAuth";
import { useFetch } from "../useFetch";

interface Person { userId: number; name: string; friendshipId: number; todayPoints?: number; todayPlays?: number }
interface FriendsData { code: string; friends: Person[]; incoming: Person[]; outgoing: Person[] }

export function Friends() {
  const { user } = useAuth();
  const member = user !== null && !user.isGuest;
  const { data, reload, error } = useFetch(member ? () => api<FriendsData>("/api/friends") : null, [user?.id]);
  const blocked = useFetch(member ? () => api<{ userId: number; name: string }[]>("/api/blocks") : null, [user?.id]);
  const challenges = useChallenges();
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState(false);

  if (!user || user.isGuest) return <SignInGate title={user ? "Create a free account" : "Sign in"} why={user ? "Friends need an account. Sign in and the games you've played as a guest come with you." : "Sign in to add friends and see how they did today."} />;

  const act = async (fn: () => Promise<unknown>) => {
    try { await fn(); await reload(); } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : "that didn't work" }); }
  };
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      const r = await api<{ status: string }>("/api/friends/request", { method: "POST", body: { code } });
      setMsg({ ok: true, text: r.status === "accepted" ? "You're now friends." : "Request sent." });
      setCode("");
      await reload();
    } catch (x) {
      setMsg({ ok: false, text: x instanceof Error ? x.message : "that didn't work" });
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="label">Share your code to connect</p>
          <h1 className="page-title">Friends</h1>
        </div>
        <CompeteTabs />
      </header>
      {error && !data && <ErrorNote message={error} retry={reload} />}

      <div className="grid gap-4 md:grid-cols-2">
        <section className="card min-w-0 p-4">
          <p className="label">Your friend code</p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <span className="num text-3xl tracking-[0.15em] text-ink sm:text-4xl sm:tracking-[0.2em]" data-testid="friend-code">{data?.code ?? user.friendCode}</span>
            <button className="btn btn-quiet" aria-label="Copy friend code" onClick={() => { void navigator.clipboard?.writeText(data?.code ?? user.friendCode); setCopied(true); }}>
              <Copy size={16} aria-hidden="true" /> {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </section>
        <form className="card flex min-w-0 flex-col gap-3 p-4" onSubmit={add}>
          <label htmlFor="friend-code" className="label">Add a friend</label>
          <div className="flex gap-2">
            <input id="friend-code" className="field min-w-0 flex-1 uppercase" placeholder="Their code" maxLength={8} value={code} aria-describedby="friend-code-hint" onChange={(e) => setCode(e.target.value)} />
            <button className="btn" type="submit" disabled={code.trim().length < 4}>Add</button>
          </div>
          {code.trim().length > 0 && code.trim().length < 4 && <p id="friend-code-hint" className="text-sm text-dim">A friend code has at least 4 characters.</p>}
          {msg && <p role="status" className={msg.ok ? "text-ok" : "text-fault"}>{msg.text}</p>}
        </form>
      </div>

      {data && data.incoming.length > 0 && (
        <section aria-label="Requests">
          <h2 className="label mb-2">Requests</h2>
          <ul className="flex flex-col gap-2">
            {data.incoming.map((p) => (
              <li key={p.friendshipId} className="card flex items-center gap-3 p-3">
                <Avatar name={p.name} size={36} /><span className="flex-1 truncate font-medium">{p.name}</span>
                <button className="btn" aria-label={`Accept ${p.name}`} onClick={() => act(() => api(`/api/friends/${p.friendshipId}/accept`, { method: "POST" }))}><Check size={16} aria-hidden="true" /> Accept</button>
                <button className="btn btn-quiet" aria-label={`Decline ${p.name}`} onClick={() => act(() => api(`/api/friends/${p.friendshipId}`, { method: "DELETE" }))}><X size={16} aria-hidden="true" /></button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <ChallengesSection data={challenges.data} error={challenges.error} reload={challenges.reload} />

      <section aria-label="Friends">
        <h2 className="label mb-2">Today's verified points</h2>
        {!data && !error && <ListSkeleton rows={2} label="Loading friends" />}
        {data && data.friends.length === 0 && <p className="text-dim">No friends yet. Trade codes to see how they're doing today.</p>}
        <ul className="flex flex-col gap-2">
          {data?.friends.map((p) => (
            <li key={p.friendshipId} className="card flex flex-wrap items-center gap-3 p-3">
              <Avatar name={p.name} size={36} /><span className="min-w-0 flex-1 truncate font-medium">{p.name}</span>
              <span className="text-sm text-dim">{p.todayPlays ?? 0} played</span>
              <span className="num w-14 text-right text-2xl">{p.todayPoints ?? 0}</span>
              <ChallengeButton userId={p.userId} name={p.name} onSent={challenges.reload} />
              <HoldButton label={`Remove ${p.name}`} onConfirm={() => act(() => api(`/api/friends/${p.friendshipId}`, { method: "DELETE" }))}><X size={16} aria-hidden="true" /></HoldButton>
              <HoldButton label={`Block ${p.name}`} onConfirm={() => act(async () => { await api("/api/blocks", { method: "POST", body: { userId: p.userId } }); await blocked.reload(); })}><Ban size={16} aria-hidden="true" /></HoldButton>
              <ReportButton targetType="user" targetId={p.userId} name={p.name} />
            </li>
          ))}
        </ul>
      </section>

      {data && data.friends.length > 0 && <ActivityFeed />}

      <SharingToggle />

      {blocked.data && blocked.data.length > 0 && (
        <section aria-label="Blocked people">
          <h2 className="label mb-2">Blocked</h2>
          <ul className="flex flex-col gap-2">
            {blocked.data.map((b) => (
              <li key={b.userId} className="card flex items-center gap-3 p-3 text-dim">
                <span className="flex-1 truncate font-medium">{b.name}</span>
                <button className="btn btn-quiet" aria-label={`Unblock ${b.name}`} onClick={async () => { await api(`/api/blocks/${b.userId}`, { method: "DELETE" }); await blocked.reload(); }}>Unblock</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data && data.outgoing.length > 0 && (
        <section aria-label="Sent requests">
          <h2 className="label mb-2">Waiting for them</h2>
          <ul className="flex flex-col gap-2">
            {data.outgoing.map((p) => (
              <li key={p.friendshipId} className="card flex items-center gap-3 p-3 text-dim">
                <Avatar name={p.name} size={36} /><span className="flex-1 truncate font-medium">{p.name}</span>
                <button className="btn btn-quiet" aria-label={`Cancel request to ${p.name}`} onClick={() => act(() => api(`/api/friends/${p.friendshipId}`, { method: "DELETE" }))}>Cancel</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
