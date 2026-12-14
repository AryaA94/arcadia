import { api } from "../api";
import type { StoreData } from "../catalog";
import { Carousel } from "../components/Carousel";
import { Shelf } from "../components/Shelf";
import { ErrorNote, ShelfSkeleton, Skeleton } from "../components/Skeleton";
import { StoreTabs } from "../components/StoreTabs";
import { useAuth } from "../useAuth";
import { useFetch } from "../useFetch";
import { Link } from "react-router-dom";

export function Store() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useFetch(() => api<StoreData>("/api/store"), [user?.id ?? 0]);
  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="label">Games</p>
          <h1 className="page-title">Store</h1>
        </div>
        <StoreTabs />
      </header>

      {loading && !data && (
        <>
          <Skeleton className="h-72 w-full" />
          <ShelfSkeleton />
        </>
      )}
      {error && !data && <ErrorNote message={error} retry={reload} />}
      {data && data.total === 0 && (
        <div className="card p-6">
          <p className="font-medium">There are no games here yet.</p>
          <p className="mt-1 text-dim">Add a folder to games/ with a manifest and it shows up here.</p>
        </div>
      )}
      {data && data.total > 0 && (
        <>
          <Carousel games={data.featured} />
          <Shelf title="Jump back in" note="What you opened most recently" games={data.recentlyPlayed} seeAll="/library" />
          <Shelf title="Recommended for you" note="Games like the ones you've played" games={data.recommended} />
          <Shelf title="Popular this month" note="Most players in the last 30 days" games={data.popular} />
          <Shelf title="Trending this week" note="Most finished plays in the last few days" games={data.trending} />
          <Shelf title="Recently added" games={data.recentlyAdded} seeAll="/browse?sort=newest" />
          {data.collections.map((c) => <Shelf key={c.id} title={c.name} note={c.description} games={c.games} />)}
          <p className="text-sm text-dim">
            Want everything in one list? <Link to="/browse">Browse all {data.total} games</Link>.
          </p>
        </>
      )}
    </div>
  );
}
