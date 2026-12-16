import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { useEffect, useState } from "react";
import { useMagnetic } from "../useMotion";
import { Link } from "react-router-dom";
import type { CatalogGame } from "../catalog";
import { VerifiedBadge } from "./GameCard";

const SECONDS = 7;
const prefersReducedMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** The store's featured games. It turns by itself only if the player hasn't asked for less motion, can be paused, and
 *  stops while the pointer or keyboard focus is on it. Previous/next buttons and dots work without any of that. */
export function Carousel({ games }: { games: CatalogGame[] }) {
  const magnet = useMagnetic<HTMLAnchorElement>();
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(prefersReducedMotion);
  const [hold, setHold] = useState(false);
  const n = games.length;
  const index = n ? i % n : 0;

  useEffect(() => {
    if (n < 2 || paused || hold) return;
    const t = setInterval(() => setI((x) => (x + 1) % n), SECONDS * 1000);
    return () => clearInterval(t);
  }, [n, paused, hold]);

  if (n === 0) return null;
  const g = games[index];
  const go = (d: number) => setI((index + d + n) % n);
  return (
    <section
      aria-roledescription="carousel" aria-label="Featured games"
      className="relative isolate overflow-hidden rounded-xl border border-line"
      onMouseEnter={() => setHold(true)} onMouseLeave={() => setHold(false)}
      onFocus={() => setHold(true)} onBlur={() => setHold(false)}
    >
      <img src={g.banner ?? g.cover} alt="" className="absolute inset-0 -z-10 size-full object-cover" />
      <div className="absolute inset-0 -z-10 bg-gradient-to-t from-bg via-bg/50 to-transparent sm:bg-gradient-to-r sm:from-bg sm:via-bg/70" />
      <div aria-live={paused || hold ? "polite" : "off"} aria-roledescription="slide" aria-label={`${index + 1} of ${n}`}
        className="flex min-h-72 flex-col justify-end gap-3 p-5 sm:min-h-80 sm:max-w-xl sm:p-8">
        <p className="label">Featured</p>
        <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">{g.name}</h2>
        <p className="text-dim">{g.tagline}</p>
        <div className="flex flex-wrap items-center gap-3">
          <Link ref={magnet} to={`/game/${g.key}`} className="btn px-7">View game</Link>
          <VerifiedBadge verified={g.verified} />
        </div>
      </div>
      {n > 1 && (
        <div className="flex items-center gap-2 border-t border-line/60 bg-bg/60 px-3 py-2 backdrop-blur">
          <button className="btn btn-quiet !min-h-9 !px-2" onClick={() => go(-1)} aria-label="Previous featured game"><ChevronLeft size={18} aria-hidden="true" /></button>
          <button className="btn btn-quiet !min-h-9 !px-2" onClick={() => go(1)} aria-label="Next featured game"><ChevronRight size={18} aria-hidden="true" /></button>
          <button className="btn btn-quiet !min-h-9 !px-2" onClick={() => setPaused(!paused)} aria-label={paused ? "Start rotating" : "Pause rotating"}>
            {paused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
          </button>
          <div className="ml-auto flex gap-1.5">
            {games.map((x, k) => (
              <button key={x.key} onClick={() => setI(k)} aria-label={`Show ${x.name}`} aria-current={k === index}
                className={`size-3 rounded-full ${k === index ? "bg-white" : "bg-white/30 hover:bg-white/60"}`} />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
