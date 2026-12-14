import { Link } from "react-router-dom";
import type { CatalogGame } from "../catalog";
import { GameCard } from "./GameCard";

/** A titled row of poster cards that scrolls sideways. Empty shelves aren't drawn. */
export function Shelf({ title, note, games, seeAll, children }: {
  title: string;
  note?: string;
  games: CatalogGame[];
  seeAll?: string;
  children?: (g: CatalogGame) => React.ReactNode;
}) {
  if (games.length === 0) return null;
  return (
    <section aria-label={title}>
      <div className="mb-3 flex items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{title}</h2>
          {note && <p className="text-sm text-dim">{note}</p>}
        </div>
        {seeAll && <Link to={seeAll} className="text-sm text-dim hover:text-ink">See all</Link>}
      </div>
      <ul className="-mx-4 flex snap-x gap-4 overflow-x-auto px-4 pb-3 md:mx-0 md:px-0">
        {games.map((g) => (
          <li key={g.key} className="w-40 shrink-0 snap-start sm:w-44">
            <GameCard game={g} to={`/game/${g.key}`} />
            {children?.(g)}
          </li>
        ))}
      </ul>
    </section>
  );
}
