import { ArrowLeft } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { SandboxFrame } from "../components/SandboxFrame";
import { VerifiedBadge } from "../components/GameCard";
import { VerifiedPlayer } from "../components/VerifiedPlayer";
import { useGames } from "../useGames";

export function Play() {
  const { key = "" } = useParams();
  const { games, loading, reload } = useGames();
  const game = games.find((g) => g.key === key);
  if (!game) {
    return loading ? <p className="text-dim">Loading…</p> : (
      <div>
        <p className="mb-3">There's no game called "{key}".</p>
        <Link to="/" className="btn">Back to Today</Link>
      </div>
    );
  }
  const back = game.cadence === "daily" ? { to: "/", label: "Today" } : { to: "/arcade", label: "Arcade" };
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <Link to={back.to} className="inline-flex min-h-10 w-fit items-center gap-2 text-sm text-dim no-underline hover:text-ink">
        <ArrowLeft size={16} aria-hidden="true" /> {back.label}
      </Link>
      <header className="flex items-center gap-4">
        <img src={game.cover} alt="" className="aspect-[2/3] w-16 rounded-lg object-cover ring-1 ring-white/15 sm:w-20" />
        <div className="min-w-0">
          <h1 className="page-title">{game.name}</h1>
          <p className="mt-1 text-dim">{game.tagline}</p>
          <div className="mt-2"><VerifiedBadge verified={game.verified} /></div>
        </div>
      </header>
      {game.verified ? <VerifiedPlayer game={game} onFinished={reload} /> : <SandboxFrame game={game} onSaved={reload} />}
    </div>
  );
}
