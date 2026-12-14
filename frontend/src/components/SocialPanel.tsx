import { UserPlus } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../useAuth";
import { useFetch } from "../useFetch";
import { Avatar } from "./Avatar";

interface Person { userId: number; name: string; friendshipId: number; todayPoints?: number; todayPlays?: number }
interface FriendsData { code: string; friends: Person[]; incoming: Person[]; outgoing: Person[] }

/** The right-hand panel on wide screens: who your friends are and how they're doing today. */
export function SocialPanel() {
  const { user } = useAuth();
  const { data } = useFetch(user && !user.isGuest ? () => api<FriendsData>("/api/friends") : null, [user?.id]);
  const ranked = [...(data?.friends ?? [])].sort((a, b) => (b.todayPoints ?? 0) - (a.todayPoints ?? 0));

  return (
    <aside aria-label="Social" className="sticky top-0 hidden h-screen w-80 shrink-0 flex-col gap-5 overflow-y-auto border-l border-line bg-surface p-5 xl:flex">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Social</h2>
        <Link to="/friends" aria-label="Add friends" className="inline-flex size-9 items-center justify-center rounded-md text-dim hover:bg-raised hover:text-ink">
          <UserPlus size={18} aria-hidden="true" />
        </Link>
      </div>

      {(!user || user.isGuest) && <p className="text-sm text-dim">Sign in to see your friends and how they did today.</p>}

      {data && data.incoming.length > 0 && (
        <Link to="/friends" className="flex items-center gap-3 rounded-lg bg-raised p-3 no-underline hover:bg-line">
          <span className="inline-flex size-6 items-center justify-center rounded-full bg-accent text-xs font-bold text-[#06222a]">{data.incoming.length}</span>
          <span className="text-sm font-medium">Friend {data.incoming.length === 1 ? "request" : "requests"}</span>
        </Link>
      )}

      {user && !user.isGuest && (
        <section>
          <h3 className="label mb-2">Friends · verified points today</h3>
          {ranked.length === 0 ? (
            <p className="text-sm text-dim">No friends yet. <Link to="/friends" className="text-accent">Share your code</Link> to connect.</p>
          ) : (
            <ul className="flex flex-col">
              {ranked.map((p) => (
                <li key={p.friendshipId} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-raised">
                  <Avatar name={p.name} size={36} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{p.name}</p>
                    <p className="text-xs text-dim">{p.todayPlays ? `${p.todayPlays} played today` : "Hasn't played today"}</p>
                  </div>
                  <span className="num text-lg">{p.todayPoints ?? 0}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </aside>
  );
}
