import { api } from "../api";
import { useFetch } from "../useFetch";
import { Avatar } from "./Avatar";
import { ErrorNote } from "./Skeleton";

interface Event { kind: "score" | "achievement"; userId: number; name: string; picture: string | null; gameName: string; points?: number; achievement?: string; at: string }

const ago = (iso: string) => {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${mins || 1} min ago`;
  if (mins < 1440) return `${Math.round(mins / 60)} h ago`;
  return `${Math.round(mins / 1440)} d ago`;
};

/** What friends did in the last two weeks: verified scores and achievements only. Friends who turned sharing off aren't here. */
export function ActivityFeed() {
  const { data, error, reload } = useFetch(() => api<{ items: Event[]; days: number }>("/api/feed"), []);
  if (error && !data) return <ErrorNote message={error} retry={reload} />;
  if (!data) return null;
  return (
    <section aria-label="Friend activity" className="flex flex-col gap-2">
      <h2 className="label">Friend activity</h2>
      {data.items.length === 0 && <p className="text-dim">Nothing from your friends in the last {data.days} days.</p>}
      <ul className="flex flex-col gap-2">
        {data.items.map((e, i) => (
          <li key={`${e.kind}-${e.userId}-${e.at}-${i}`} className="card flex items-center gap-3 p-3">
            <Avatar name={e.name} picture={e.picture} size={32} />
            <span className="min-w-0 flex-1 break-words">
              <strong>{e.name}</strong> {e.kind === "score" ? <>scored <span className="num">{e.points}</span> in {e.gameName}</> : <>unlocked "{e.achievement}" in {e.gameName}</>}
            </span>
            <time dateTime={e.at} className="shrink-0 text-xs text-dim">{ago(e.at)}</time>
          </li>
        ))}
      </ul>
    </section>
  );
}

