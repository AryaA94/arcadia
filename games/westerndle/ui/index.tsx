import { useMemo, useState } from "react";
import type { VerifiedGameProps } from "@hub/types";

type Match = "correct" | "close" | "wrong" | "unknown";
interface Num { value: number | null; match: Match; hint: "higher" | "lower" | null }
interface Guess {
  buildingId: string;
  name: string;
  correct: boolean;
  zone: { value: string; match: Match };
  category: { value: string; match: Match };
  yearBuilt: Num;
  size: Num;
  distanceM: number;
  direction: string | null;
  proximity: number;
}
interface View {
  puzzle: number;
  status: "playing" | "won" | "lost";
  maxGuesses: number;
  guesses: Guess[];
  clues?: { key: string; label: string; after: number; value: string | null }[];
  answer?: { id: string; name: string; facts: { text: string; source: { title: string; url: string } | null }[] };
}
interface Info { buildings: { id: string; name: string; aliases: string[] }[] }

function Tile({ label, match, children }: { label: string; match: Match; children: React.ReactNode }) {
  return (
    <div className={`tile-${match} flex min-h-16 flex-col justify-between rounded-lg border p-2.5`}>
      <span className="text-[10px] font-semibold uppercase tracking-wider opacity-80">{label}</span>
      <span className="text-sm font-medium leading-tight">{children}</span>
    </div>
  );
}

function GuessRow({ g }: { g: Guess }) {
  const numeric = (n: Num, up: string, down: string, fmt: (v: number) => string) =>
    n.value === null ? "Unknown" : `${fmt(n.value)}${n.hint === "higher" ? ` · ${up}` : n.hint === "lower" ? ` · ${down}` : ""}`;
  return (
    <li className="card p-3">
      <p className="mb-2 font-semibold">{g.name}</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Tile label="Zone" match={g.zone.match}>{g.zone.value}</Tile>
        <Tile label="Type" match={g.category.match}>{g.category.value}</Tile>
        <Tile label="Built" match={g.yearBuilt.match}>{numeric(g.yearBuilt, "later", "earlier", String)}</Tile>
        <Tile label="Size" match={g.size.match}>{numeric(g.size, "larger", "smaller", (v) => `${v.toLocaleString()} sq ft`)}</Tile>
        <Tile label="Distance" match={g.correct ? "correct" : g.proximity >= 70 ? "close" : "wrong"}>
          {g.correct ? "Here" : `${g.distanceM} m ${g.direction ?? ""}`}
        </Tile>
      </div>
    </li>
  );
}

export default function Westerndle({ view, info, busy, act }: VerifiedGameProps<View, Info>) {
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const over = view.status !== "playing";
  const used = new Set(view.guesses.map((g) => g.buildingId));

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || !info) return [];
    return info.buildings.filter((b) => !used.has(b.id) && (b.name.toLowerCase().includes(q) || b.aliases.some((a) => a.toLowerCase() === q))).slice(0, 6);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, info, view.guesses.length]);

  const guess = async (id: string) => {
    setError(null);
    try {
      await act({ type: "guess", buildingId: id });
      setQuery("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "that didn't work");
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-baseline justify-between">
        <p className="label">Puzzle #{view.puzzle}</p>
        <p className="text-sm text-dim">{view.guesses.length} of {view.maxGuesses} guesses</p>
      </div>

      {view.clues && (
        <div className="grid grid-cols-3 gap-2" aria-label="Clues">
          {view.clues.map((c) => (
            <Tile key={c.key} label={c.label} match={c.value ? "close" : "unknown"}>
              {c.value ?? `After ${c.after} guesses`}
            </Tile>
          ))}
        </div>
      )}

      {!over && (
        <div className="relative">
          <label htmlFor="westerndle-guess" className="label mb-1 block">Which building?</label>
          <input
            id="westerndle-guess" className="field" role="combobox" aria-expanded={matches.length > 0} aria-controls="westerndle-options" autoComplete="off"
            placeholder="Start typing a building name" value={query} disabled={busy} onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && matches.length) { e.preventDefault(); void guess(matches[0].id); } }}
          />
          {matches.length > 0 && (
            <ul id="westerndle-options" role="listbox" className="card absolute inset-x-0 z-20 mt-1 overflow-hidden !bg-raised shadow-2xl">
              {matches.map((b) => (
                <li key={b.id} role="option" aria-selected={false}>
                  <button type="button" className="min-h-11 w-full px-3 text-left hover:bg-accent/15" onClick={() => void guess(b.id)}>{b.name}</button>
                </li>
              ))}
            </ul>
          )}
          {error && <p role="alert" className="mt-2 text-sm text-fault">{error}</p>}
        </div>
      )}

      <ol className="flex flex-col gap-2">
        {[...view.guesses].reverse().map((g) => <GuessRow key={g.buildingId} g={g} />)}
      </ol>

      {over && view.answer && (
        <section className="card p-4" aria-label="Answer">
          <p className="label">{view.status === "won" ? "You got it" : "The answer was"}</p>
          <p className="text-2xl font-bold tracking-tight">{view.answer.name}</p>
          {view.answer.facts.length > 0 && (
            <ul className="mt-3 flex list-disc flex-col gap-1 pl-5 text-sm text-dim">
              {view.answer.facts.map((f, i) => (
                <li key={i}>{f.text}{f.source && <> <a href={f.source.url} target="_blank" rel="noreferrer noopener" className="text-accent underline">{f.source.title}</a></>}</li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
