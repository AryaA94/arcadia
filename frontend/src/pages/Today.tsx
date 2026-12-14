import { Link } from "react-router-dom";
import type { Game } from "@hub/types";
import { GameCard, VerifiedBadge, statusOf } from "../components/GameCard";
import { GuestCard, SignInGate } from "../components/SignIn";
import { useAuth } from "../useAuth";
import { useGames } from "../useGames";
import { CardGridSkeleton, ErrorNote } from "../components/Skeleton";

export function formatDay(iso: string | null): string {
  if (!iso) return "";
  return new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
}

/** The one game to nudge toward: the first daily game not finished yet, else the first. */
function Featured({ game }: { game: Game }) {
  const st = statusOf(game);
  return (
    <section aria-label="Up next" className="relative isolate overflow-hidden rounded-xl border border-line">
      <img src={game.cover} alt="" aria-hidden="true" className="absolute inset-0 -z-10 size-full scale-125 object-cover opacity-30 blur-2xl grayscale" />
      <div className="absolute inset-0 -z-10 bg-gradient-to-r from-bg via-bg/80 to-bg/40" />
      <div className="flex items-center gap-6 p-5 sm:p-8">
        <div className="min-w-0 flex-1">
          <p className="label">{st.done ? "Played today" : "Up next"}</p>
          <h2 className="mt-1 text-3xl font-bold tracking-tight sm:text-4xl">{game.name}</h2>
          <p className="mt-2 max-w-md text-dim">{game.tagline}</p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Link to={`/play/${game.key}`} className="btn px-7">{st.action}</Link>
            <VerifiedBadge verified={game.verified} />
            <span className={`text-sm ${st.done ? "text-ok" : "text-dim"}`}>{st.text}</span>
          </div>
        </div>
        <img src={game.cover} alt="" className="hidden aspect-[2/3] w-36 shrink-0 rounded-lg object-cover shadow-2xl ring-1 ring-white/15 sm:block lg:w-44" />
      </div>
    </section>
  );
}

export function Today() {
  const { user } = useAuth();
  const { games, date, loading, error, filter, reload } = useGames();
  const daily = games.filter((g) => g.cadence === "daily");
  const shown = filter(daily);
  const verifiedToday = daily.reduce((n, g) => n + (g.status?.state === "done" && g.verified ? g.status.points ?? 0 : 0), 0);
  const played = daily.filter((g) => g.status?.state === "done").length;
  const featured = daily.find((g) => g.status?.state !== "done") ?? daily[0];

  return (
    <div className="flex flex-col gap-7">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="label">{formatDay(date)}</p>
          <h1 className="page-title">Today</h1>
        </div>
        {user && daily.length > 0 && (
          <dl className="flex gap-3" aria-label="Today's totals">
            <div className="card min-w-28 px-4 py-2.5"><dt className="label">Verified points</dt><dd className="num text-2xl" data-testid="today-points">{verifiedToday}</dd></div>
            <div className="card min-w-28 px-4 py-2.5"><dt className="label">Played</dt><dd className="num text-2xl">{played}<span className="text-base font-medium text-dim"> / {daily.length}</span></dd></div>
          </dl>
        )}
      </header>

      {!user && <SignInGate title="Play now, sign in later" why="Pick any game below. No account needed. Sign in to keep your scores on every device and join leagues." />}
      {user?.isGuest && <GuestCard />}
      {featured && <Featured game={featured} />}

      <section aria-label="Daily games">
        <h2 className="mb-3 text-lg font-semibold">Daily games</h2>
        {loading && games.length === 0 && <CardGridSkeleton count={3} />}
        {error && <ErrorNote message={error} retry={() => void reload()} />}
        {!loading && daily.length === 0 && !error && <p className="text-dim">No daily games yet. Add a folder to games/ and it shows up here.</p>}
        {!loading && daily.length > 0 && shown.length === 0 && <p className="text-dim">No daily games match your search.</p>}
        <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
          {shown.map((g) => <GameCard key={g.key} game={g} />)}
        </div>
      </section>
    </div>
  );
}
