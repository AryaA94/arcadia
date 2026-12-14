import { SearchX } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { FEATURE_LABELS, type CatalogPage } from "../catalog";
import { GameCard } from "../components/GameCard";
import { ErrorNote, Skeleton } from "../components/Skeleton";
import { StoreTabs } from "../components/StoreTabs";
import { useAuth } from "../useAuth";
import { useFetch } from "../useFetch";

const SORTS = [
  ["featured", "Featured"], ["popular", "Most popular"], ["trending", "Trending"], ["newest", "Newest"], ["name", "A to Z"],
] as const;
const FILTER_KEYS = ["genre", "feature", "cadence", "type", "favorites"] as const;

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Every game, searchable and filterable. The address holds the search, so a filtered list can be linked or reloaded. */
export function Browse() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const sort = params.get("sort") ?? (q.trim() ? "relevance" : "featured");
  const qs = new URLSearchParams();
  const debouncedQ = useDebounced(q.trim(), 200);
  if (debouncedQ) qs.set("q", debouncedQ);
  for (const k of FILTER_KEYS) if (params.get(k)) qs.set(k, params.get(k)!);
  if (params.get("sort")) qs.set("sort", params.get("sort")!);
  qs.set("page", String(page));
  qs.set("limit", "24");
  const { data, error, loading, reload } = useFetch(() => api<CatalogPage>(`/api/catalog?${qs}`), [qs.toString(), user?.id ?? 0]);

  const set = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "page") next.delete("page");
    setParams(next, { replace: true });
  };
  const active = FILTER_KEYS.filter((k) => params.get(k)).length + (q.trim() ? 1 : 0);
  const clear = () => setParams(new URLSearchParams(), { replace: true });
  const f = data?.facets;
  const chip = (on: boolean) => `min-h-9 rounded-full border px-3.5 text-sm font-medium ${on ? "border-white bg-white text-bg" : "border-line bg-surface text-dim hover:text-ink"}`;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="label">Games</p>
          <h1 className="page-title">Browse</h1>
        </div>
        <StoreTabs />
      </header>

      <section aria-label="Filters" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button className={chip(!params.get("genre"))} aria-pressed={!params.get("genre")} onClick={() => set("genre", null)}>All genres</button>
          {f?.genres.map((g) => (
            <button key={g.id} className={chip(params.get("genre") === g.id)} aria-pressed={params.get("genre") === g.id} onClick={() => set("genre", params.get("genre") === g.id ? null : g.id)}>
              {g.label} <span className="text-dim">{g.count}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm text-dim">Features
            <select className="field !min-h-10 !w-auto" value={params.get("feature") ?? ""} onChange={(e) => set("feature", e.target.value || null)}>
              <option value="">Any</option>
              {f?.features.map((x) => <option key={x.id} value={x.id}>{FEATURE_LABELS[x.id] ?? x.id} ({x.count})</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm text-dim">Plays
            <select className="field !min-h-10 !w-auto" value={params.get("cadence") ?? ""} onChange={(e) => set("cadence", e.target.value || null)}>
              <option value="">Daily or any time</option>
              <option value="daily">Daily</option>
              <option value="anytime">Any time</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm text-dim">Scoring
            <select className="field !min-h-10 !w-auto" value={params.get("type") ?? ""} onChange={(e) => set("type", e.target.value || null)}>
              <option value="">Any</option>
              <option value="verified">Scored by Arcadia</option>
              <option value="external">Scored on the game's site</option>
              <option value="sandboxed">Browser (unverified)</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm text-dim">Sort by
            <select className="field !min-h-10 !w-auto" value={sort} onChange={(e) => set("sort", e.target.value)}>
              {q.trim() && <option value="relevance">Best match</option>}
              {SORTS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
          </label>
          <label className="flex min-h-10 items-center gap-2 text-sm text-dim">
            <input type="checkbox" checked={params.get("favorites") === "true"} onChange={(e) => set("favorites", e.target.checked ? "true" : null)} /> Favorites only
          </label>
          {active > 0 && <button className="btn btn-quiet" onClick={clear}>Clear filters</button>}
        </div>
      </section>

      {error && !data && <ErrorNote message={error} retry={reload} />}
      {loading && !data && (
        <div role="status" aria-label="Loading games" className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => <Skeleton key={i} className="aspect-[2/3]" />)}
        </div>
      )}
      {data && (
        <>
          <p className="text-sm text-dim" aria-live="polite">{data.total} {data.total === 1 ? "game" : "games"}{q.trim() ? <> matching “{q.trim()}”</> : null}</p>
          {data.items.length === 0 ? (
            <div className="card flex flex-col items-start gap-3 p-6">
              <SearchX aria-hidden="true" className="text-dim" />
              <p className="font-medium">No games match.</p>
              <p className="text-dim">Try fewer words or a different filter.</p>
              {active > 0 && <button className="btn" onClick={clear}>Clear filters</button>}
            </div>
          ) : (
            <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
              {data.items.map((g) => <li key={g.key}><GameCard game={g} to={`/game/${g.key}`} /></li>)}
            </ul>
          )}
          {data.pages > 1 && (
            <div className="flex items-center justify-center gap-3 text-sm text-dim">
              <button className="btn btn-quiet" disabled={page <= 1} onClick={() => set("page", String(page - 1))}>Previous</button>
              <span>Page {data.page} of {data.pages}</span>
              <button className="btn btn-quiet" disabled={page >= data.pages} onClick={() => set("page", String(page + 1))}>Next</button>
            </div>
          )}
        </>
      )}
      <p className="text-sm text-dim">Only looking for today's puzzles? <Link to="/today">Today</Link> lists the daily games.</p>
    </div>
  );
}
