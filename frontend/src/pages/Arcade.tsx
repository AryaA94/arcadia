import { CircleHelp } from "lucide-react";
import { GameCard } from "../components/GameCard";
import { StoreTabs } from "../components/StoreTabs";
import { useGames } from "../useGames";
import { CardGridSkeleton, ErrorNote } from "../components/Skeleton";

export function Arcade() {
  const { games, loading, error, filter, reload } = useGames();
  const anytime = games.filter((g) => g.cadence === "anytime");
  const shown = filter(anytime);
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="label">Play any time</p>
          <h1 className="page-title">Arcade</h1>
        </div>
        <StoreTabs />
      </header>
      <p className="card flex max-w-2xl items-start gap-3 p-4 text-sm text-dim">
        <CircleHelp size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-amber" />
        <span>Browser games run in a sandbox and report their own score, so the server can't check them. Those scores are marked <strong className="font-semibold text-amber">Unverified</strong> and never count in leagues.</span>
      </p>
      {loading && games.length === 0 && <CardGridSkeleton count={3} />}
      {error && <ErrorNote message={error} retry={() => void reload()} />}
      {!loading && anytime.length === 0 && !error && <p className="text-dim">No arcade games yet.</p>}
      {!loading && anytime.length > 0 && shown.length === 0 && <p className="text-dim">No arcade games match your search.</p>}
      <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
        {shown.map((g) => <GameCard key={g.key} game={g} />)}
      </div>
    </div>
  );
}
