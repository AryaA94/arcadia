import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { lastPlayed, type LibraryData, type LibraryGame } from "../catalog";
import { Shelf } from "../components/Shelf";
import { ErrorNote, ShelfSkeleton } from "../components/Skeleton";
import { StoreTabs } from "../components/StoreTabs";
import { VerifiedBadge } from "../components/GameCard";
import { SignInGate } from "../components/SignIn";
import { useAuth } from "../useAuth";
import { useFetch } from "../useFetch";

const meta = (g: LibraryGame) => (
  <p className="mt-0.5 text-xs text-dim">{lastPlayed(g.personal.lastPlayedAt)}{g.personal.best !== null ? ` · best ${g.personal.best}` : ""}</p>
);

export function Library() {
  const { user, ready } = useAuth();
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useFetch(user ? () => api<LibraryData>(`/api/library?page=${page}&limit=10`) : null, [user?.id ?? 0, page]);
  const empty = data && !data.continuePlaying.length && !data.recentlyPlayed.length && !data.favorites.length && !data.history.total;
  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="label">Yours</p>
          <h1 className="page-title">Library</h1>
        </div>
        <StoreTabs />
      </header>

      {ready && !user && <SignInGate title="Your library" why="Games you play and favorite collect here. Start playing as a guest, or sign in to keep your library on every device." />}
      {user && loading && !data && <ShelfSkeleton />}
      {error && !data && <ErrorNote message={error} retry={reload} />}
      {empty && (
        <div className="card p-6">
          <p className="font-medium">Nothing here yet.</p>
          <p className="mt-1 text-dim">Open a game and it shows up here. Favorite one on its page to pin it.</p>
          <Link to="/browse" className="btn mt-4 w-fit">Browse games</Link>
        </div>
      )}
      {data && (
        <>
          <Shelf title="Continue playing" note="Started today, not finished" games={data.continuePlaying}>{(g) => meta(g as LibraryGame)}</Shelf>
          <Shelf title="Recently played" games={data.recentlyPlayed}>{(g) => meta(g as LibraryGame)}</Shelf>
          <Shelf title="Favorites" games={data.favorites}>{(g) => meta(g as LibraryGame)}</Shelf>
          {data.history.total > 0 && (
            <section aria-label="Play history">
              <h2 className="mb-3 text-lg font-semibold">Play history</h2>
              <ul className="flex flex-col gap-2">
                {data.history.items.map((h) => (
                  <li key={h.id} className="card flex flex-wrap items-center gap-3 p-3">
                    <Link to={`/game/${h.game}`} className="min-w-0 flex-1 truncate font-medium">{h.name}</Link>
                    <span className="text-sm text-dim">{h.playedOn}</span>
                    <VerifiedBadge verified={h.verified} />
                    <span className="num w-14 text-right text-xl">{h.points}</span>
                  </li>
                ))}
              </ul>
              {data.history.pages > 1 && (
                <div className="mt-3 flex items-center justify-between gap-3 text-sm text-dim">
                  <span>{data.history.total} plays</span>
                  <div className="flex items-center gap-2">
                    <button className="btn btn-quiet" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
                    <span>Page {data.history.page} of {data.history.pages}</span>
                    <button className="btn btn-quiet" disabled={page >= data.history.pages} onClick={() => setPage(page + 1)}>Next</button>
                  </div>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
