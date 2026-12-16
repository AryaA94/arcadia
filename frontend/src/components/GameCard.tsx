import { CircleHelp, ShieldCheck } from "lucide-react";
import type { CSSProperties } from "react";
import { Link } from "react-router-dom";
import type { Game } from "@hub/types";
import { useTilt } from "../useMotion";
import { GameMotion } from "./GameMotion";

export function VerifiedBadge({ verified }: { verified: boolean }) {
  return verified ? (
    <span className="chip chip-verified"><ShieldCheck size={13} aria-hidden="true" />Verified</span>
  ) : (
    <span className="chip chip-unverified"><CircleHelp size={13} aria-hidden="true" />Unverified</span>
  );
}

export function statusOf(g: Game): { text: string; done: boolean; action: string } {
  const st = g.status;
  if (!st) return { text: "Play now", done: false, action: "Play" };
  if (g.cadence === "daily") {
    if (st.state === "done") return { text: `Today ${st.points ?? 0}/100`, done: true, action: "View" };
    if (st.state === "playing") return { text: "In progress", done: false, action: "Continue" };
    return { text: "Not played today", done: false, action: "Play" };
  }
  if (st.state === "done") return { text: `Best ${st.best ?? 0}/100 · ${st.plays} ${st.plays === 1 ? "play" : "plays"}`, done: true, action: "Play" };
  return { text: "Not played yet", done: false, action: "Play" };
}

/** A poster-style tile, like a library shelf. */
export function GameCard({ game, to }: { game: Game; to?: string }) {
  const st = statusOf(game);
  const tilt = useTilt<HTMLAnchorElement>();
  return (
    <Link ref={tilt} to={to ?? `/play/${game.key}`} className="group tilt handoff block no-underline" aria-label={to ? game.name : `${st.action} ${game.name}`}>
      <div style={game.theme ? ({ "--gm": game.theme.accent } as CSSProperties) : undefined}
        className="relative aspect-[2/3] overflow-hidden rounded-[20px] bg-surface ring-1 ring-[color:color-mix(in_srgb,var(--gm,#fff)_40%,transparent)] shadow-[0_0_26px_-6px_color-mix(in_srgb,var(--gm,transparent)_45%,transparent)] transition duration-200 group-hover:-translate-y-1 group-hover:ring-2 group-hover:ring-[color:var(--gm,rgb(255_255_255/0.7))] group-hover:shadow-[0_0_34px_-4px_color-mix(in_srgb,var(--gm,transparent)_65%,transparent)] group-active:translate-y-0 group-active:scale-[0.985]">
        <img src={game.cover} alt="" className="size-full object-cover transition duration-300 group-hover:scale-[1.03]" loading="lazy" />
        <GameMotion theme={game.theme} />
        <div className="absolute left-2.5 top-2.5"><VerifiedBadge verified={game.verified} /></div>
        <div className="absolute inset-x-0 bottom-0 flex items-end bg-gradient-to-t from-black/90 to-transparent p-3 pt-10">
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${st.done ? "bg-ok/20 text-ok" : "bg-white/15 text-white"}`}>{st.text}</span>
        </div>
      </div>
      <p className="mt-2.5 truncate px-1 font-bold">{game.name}</p>
      <p className="truncate px-1 text-sm text-dim">{game.cadence === "daily" ? "Daily" : "Any time"} · {game.type === "external" ? "Opens game site" : game.verified ? "Server scored" : "Browser game"}</p>
    </Link>
  );
}
