import { Link } from "react-router-dom";
import { useState } from "react";
import { api } from "../api";
import { NOTIFICATIONS_CHANGED } from "../components/NotificationBell";
import { ErrorNote, Skeleton } from "../components/Skeleton";
import { SignInGate } from "../components/SignIn";
import { useAuth } from "../useAuth";
import { useFetch } from "../useFetch";

interface Item { id: number; kind: string; data: Record<string, string | number | null>; at: string; read: boolean }
interface Page { unread: number; total: number; page: number; pages: number; items: Item[] }

/** Everything here is written by the server from real events, so the text is built from known fields only. */
export function describe(n: Item): { text: string; to?: string } {
  const d = n.data;
  switch (n.kind) {
    case "friend_request": return { text: `${d.name} sent you a friend request.`, to: "/friends" };
    case "friend_accepted": return { text: `${d.name} accepted your friend request.`, to: "/friends" };
    case "achievement": return { text: `You unlocked "${d.achievement}" in ${d.game} (+${d.xp} XP).`, to: "/profile" };
    case "challenge_received": return { text: `${d.sender} challenged you to ${d.gameName}.`, to: "/friends" };
    case "challenge_result": {
      if (d.status === "expired") return { text: `Your ${d.gameName} challenge with ${d.opponent} ran out before you both played.`, to: "/friends" };
      const how = d.outcome === "won" ? "You won" : d.outcome === "lost" ? "You lost" : "You tied";
      return { text: `${how} your ${d.gameName} challenge with ${d.opponent}, ${d.yourPoints} to ${d.theirPoints}.`, to: "/friends" };
    }
    default: return { text: "Something happened." };
  }
}

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function Notifications() {
  const { user } = useAuth();
  const member = user !== null && !user.isGuest;
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useFetch(member ? () => api<Page>(`/api/notifications?page=${page}`) : null, [user?.id ?? 0, page]);
  if (!member) return <SignInGate title={user ? "Create a free account" : "Sign in"} why="Notifications tell you about friend requests, challenges and achievements, which all need an account." />;
  const mark = async (ids?: number[]) => {
    await api("/api/notifications/read", { method: "POST", body: ids ? { ids } : {} });
    window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
    await reload();
  };
  const readAll = () => mark();
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="label">Friend requests, challenges and achievements</p>
          <h1 className="page-title">Notifications</h1>
        </div>
        {data && data.unread > 0 && <button className="btn btn-quiet" onClick={readAll}>Mark all read</button>}
      </header>
      {error && <ErrorNote message={error} retry={reload} />}
      {loading && !data && <div role="status" aria-label="Loading notifications" className="flex flex-col gap-2"><Skeleton className="h-14" /><Skeleton className="h-14" /><Skeleton className="h-14" /></div>}
      {data && data.items.length === 0 && <p className="card p-5 text-dim">Nothing yet. When a friend adds you, challenges you, or you unlock an achievement, it shows up here.</p>}
      <ul className="flex flex-col gap-2">
        {data?.items.map((n) => {
          const { text, to } = describe(n);
          return (
            <li key={n.id} className={`card flex items-start gap-3 p-3 ${n.read ? "text-dim" : ""}`}>
              {!n.read && <span aria-label="Unread" className="mt-2 h-2 w-2 shrink-0 rounded-full bg-accent" />}
              <div className="min-w-0 flex-1">
                <p className="break-words">{to ? <Link to={to} className="text-inherit">{text}</Link> : text}</p>
                <p className="text-xs text-dim">{when(n.at)}</p>
              </div>
              {!n.read && <button className="btn btn-quiet" aria-label={`Mark read: ${text}`} onClick={() => mark([n.id])}>Read</button>}
            </li>
          );
        })}
      </ul>
      {data && data.pages > 1 && (
        <nav aria-label="Pages" className="flex items-center justify-center gap-3">
          <button className="btn btn-quiet" disabled={page <= 1} onClick={() => setPage(page - 1)}>Newer</button>
          <span className="text-sm text-dim">Page {data.page} of {data.pages}</span>
          <button className="btn btn-quiet" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Older</button>
        </nav>
      )}
    </div>
  );
}
