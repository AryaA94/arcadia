import { ArrowLeft, ExternalLink } from "lucide-react";
import { useMagnetic } from "../useMotion";
import { Link, useParams } from "react-router-dom";
import { api } from "../api";
import { FEATURE_LABELS, formatDate, lastPlayed, scoringNote, type GameDetailData } from "../catalog";
import { GameAchievements } from "../components/GameAchievements";
import { Leaderboard } from "../components/Leaderboard";
import { FavoriteButton } from "../components/FavoriteButton";
import { VerifiedBadge, statusOf } from "../components/GameCard";
import { Shelf } from "../components/Shelf";
import { ErrorNote, Skeleton } from "../components/Skeleton";
import { useAuth } from "../useAuth";
import { useFetch } from "../useFetch";

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><dt className="label">{label}</dt><dd className="mt-0.5">{children}</dd></div>;
}

export function GameDetail() {
  const magnet = useMagnetic<HTMLAnchorElement>();
  const { key = "" } = useParams();
  const { user } = useAuth();
  const { data: g, error, loading, reload } = useFetch(() => api<GameDetailData>(`/api/games/${encodeURIComponent(key)}/detail`), [key, user?.id ?? 0]);

  if (loading && !g) return <div role="status" aria-label="Loading game" className="flex flex-col gap-4"><Skeleton className="h-64 w-full" /><Skeleton className="h-8 w-64" /><Skeleton className="h-24 w-full" /></div>;
  if (!g) {
    return error === "no such game" ? (
      <div className="flex flex-col gap-3">
        <h1 className="page-title">Game not found</h1>
        <p className="text-dim">There's no game called "{key}", or it has been taken down.</p>
        <Link to="/browse" className="btn w-fit">Browse games</Link>
      </div>
    ) : <ErrorNote message={error ?? "couldn't load this game"} retry={reload} />;
  }

  const st = statusOf(g);
  const range = g.score.min !== undefined && g.score.max !== undefined ? `${g.score.min}–${g.score.max} ${g.score.label ?? "points"}, scaled to 0–100` : null;
  return (
    <article className="mx-auto flex max-w-5xl flex-col gap-8" aria-labelledby="game-title">
      <Link to="/browse" className="inline-flex min-h-10 w-fit items-center gap-2 text-sm text-dim no-underline hover:text-ink">
        <ArrowLeft size={16} aria-hidden="true" /> Browse
      </Link>

      <header className="relative isolate overflow-hidden rounded-xl border border-line">
        <img src={g.banner ?? g.cover} alt="" className="absolute inset-0 -z-10 size-full object-cover" />
        <div className="absolute inset-0 -z-10 bg-gradient-to-t from-bg via-bg/70 to-bg/20" />
        <div className="flex flex-col gap-5 p-5 pt-32 sm:flex-row sm:items-end sm:p-8 sm:pt-40">
          <img src={g.cover} alt="" className="hidden aspect-[2/3] w-32 shrink-0 rounded-lg object-cover shadow-2xl ring-1 ring-white/15 sm:block" />
          <div className="min-w-0 flex-1">
            <h1 id="game-title" className="page-title !text-4xl">{g.name}</h1>
            <p className="mt-2 max-w-xl text-dim">{g.tagline}</p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Link ref={magnet} to={`/play/${g.key}`} className="btn px-8 max-md:fixed max-md:inset-x-4 max-md:bottom-[4.75rem] max-md:z-40 max-md:shadow-[0_8px_30px_rgb(0_0_0/0.5)]" aria-label={`${st.action} ${g.name}`}>
                {g.external && <ExternalLink size={16} aria-hidden="true" />}{st.action === "Play" ? "Play" : st.action}
              </Link>
              {/* Becoming a guest by tapping this must not reset it, so guests share the signed-out key. */}
              <FavoriteButton key={`${g.key}-${user && !user.isGuest ? user.id : "visitor"}`} gameKey={g.key} name={g.name} initial={g.isFavorite} />
              <VerifiedBadge verified={g.verified} />
              <span className={`text-sm ${st.done ? "text-ok" : "text-dim"}`}>{st.text}</span>
            </div>
          </div>
        </div>
      </header>

      <div className="grid gap-8 lg:grid-cols-[1fr_20rem]">
        <div className="flex min-w-0 flex-col gap-8">
          {g.description && (
            <section aria-label="About this game">
              <h2 className="mb-2 text-lg font-semibold">About</h2>
              <p className="whitespace-pre-line text-dim">{g.description}</p>
            </section>
          )}
          {g.screenshots.length > 0 && (
            <section aria-label="Screenshots">
              <h2 className="mb-2 text-lg font-semibold">Screenshots</h2>
              <ul className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-3 md:mx-0 md:px-0">
                {g.screenshots.map((s, i) => (
                  <li key={s} className="shrink-0 snap-start">
                    <a href={s} target="_blank" rel="noopener noreferrer"><img src={s} alt={`${g.name} screenshot ${i + 1}`} loading="lazy" className="h-56 rounded-lg object-cover ring-1 ring-white/15 sm:h-72" /></a>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <Leaderboard gameKey={g.key} />
          <GameAchievements gameKey={g.key} gameName={g.name} />
          <section aria-label="How scoring works">
            <h2 className="mb-2 text-lg font-semibold">How scoring works</h2>
            <p className="text-dim">{scoringNote(g.type)}</p>
            {range && <p className="mt-2 text-sm text-dim">Raw score: {range}.</p>}
          </section>
        </div>

        <aside className="flex flex-col gap-4">
          <dl className="card grid gap-4 p-4">
            <Fact label="Plays">{g.cadence === "daily" ? "One game a day" : "Any time"}</Fact>
            {g.genres.length > 0 && (
              <Fact label="Genres">
                <span className="flex flex-wrap gap-2">{g.genres.map((x) => <Link key={x.id} to={`/browse?genre=${x.id}`} className="chip chip-plain no-underline">{x.label}</Link>)}</span>
              </Fact>
            )}
            {g.features.length > 0 && <Fact label="Features"><span className="flex flex-wrap gap-2">{g.features.map((x) => <Link key={x} to={`/browse?feature=${x}`} className="chip chip-plain no-underline">{FEATURE_LABELS[x] ?? x}</Link>)}</span></Fact>}
            {g.tags.length > 0 && <Fact label="Tags"><span className="text-dim">{g.tags.join(", ")}</span></Fact>}
            {g.developer && (
              <Fact label="Developer">
                {g.developer.url ? <a href={g.developer.url} target="_blank" rel="noopener noreferrer">{g.developer.name}</a> : g.developer.name}
              </Fact>
            )}
            {g.releaseDate && <Fact label="Released">{formatDate(g.releaseDate)}</Fact>}
            {g.version && <Fact label="Version">{g.version}</Fact>}
          </dl>
          <dl className="card grid gap-4 p-4" aria-label="Play counts">
            <Fact label="Finished plays">
              {g.stats.plays === 0 ? <span className="text-dim">None yet</span> : <><span className="num text-2xl">{g.stats.plays}</span> <span className="text-dim">by {g.stats.players} {g.stats.players === 1 ? "player" : "players"}</span></>}
            </Fact>
            {g.personal && <Fact label="You">{g.personal.plays === 0 ? <span className="text-dim">{lastPlayed(g.personal.lastPlayedAt)}</span> : <>{g.personal.plays} {g.personal.plays === 1 ? "play" : "plays"} · best <span className="num">{g.personal.best}</span> · <span className="text-dim">{lastPlayed(g.personal.lastPlayedAt)}</span></>}</Fact>}
          </dl>
        </aside>
      </div>

      <Shelf title="Similar games" note="They share genres or tags with this one" games={g.similar} />
    </article>
  );
}
