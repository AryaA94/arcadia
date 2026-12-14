import { ArrowLeft } from "lucide-react";
import { useEffect, useState, type CSSProperties } from "react";
import { Link, useParams } from "react-router-dom";
import { GameMotion } from "../components/GameMotion";
import { SandboxFrame } from "../components/SandboxFrame";
import { VerifiedBadge } from "../components/GameCard";
import { ExternalLauncher } from "../components/ExternalLauncher";
import { VerifiedPlayer } from "../components/VerifiedPlayer";
import { SignInGate } from "../components/SignIn";
import { useAuth } from "../useAuth";
import { useGames } from "../useGames";

export function Play() {
  const { key = "" } = useParams();
  const { games, loading, reload } = useGames();
  const { user, ready, signInAsGuest } = useAuth();
  const [guestError, setGuestError] = useState<string | null>(null);
  const game = games.find((g) => g.key === key);

  // Opening a game is all it takes: no account needed. A guest is made quietly and becomes the account on sign-in.
  useEffect(() => {
    if (ready && !user) signInAsGuest().catch((e) => setGuestError(e instanceof Error ? e.message : "couldn't start a guest session"));
  }, [ready, user, signInAsGuest]);
  if (!game) {
    return loading ? <p className="text-dim">Loading…</p> : (
      <div>
        <p className="mb-3">There's no game called "{key}".</p>
        <Link to="/" className="btn">Back to the store</Link>
      </div>
    );
  }
  const back = game.cadence === "daily" ? { to: "/today", label: "Today" } : { to: "/arcade", label: "Arcade" };
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <Link to={back.to} className="inline-flex min-h-10 w-fit items-center gap-2 text-sm text-dim no-underline hover:text-ink">
        <ArrowLeft size={16} aria-hidden="true" /> {back.label}
      </Link>
      <header className="relative flex items-center gap-4 overflow-hidden rounded-xl p-3"
        style={game.theme ? ({ "--gm": game.theme.accent, background: `radial-gradient(120% 140% at 0% 0%, color-mix(in srgb, ${game.theme.accent} 16%, transparent), transparent 60%)` } as CSSProperties) : undefined}>
        <GameMotion key={game.key} theme={game.theme} mode="launch" />
        <img src={game.cover} alt="" className="relative aspect-[2/3] w-16 rounded-lg object-cover ring-1 ring-white/15 sm:w-20" />
        <div className="relative min-w-0">
          <h1 className="page-title">{game.name}</h1>
          <p className="mt-1 text-dim">{game.tagline}</p>
          <div className="mt-2"><VerifiedBadge verified={game.verified} /></div>
        </div>
      </header>
      {!user && (guestError ? <SignInGate why={guestError} /> : <p className="text-dim">Getting ready…</p>)}
      {user && game.type === "verified" && <VerifiedPlayer game={game} onFinished={reload} />}
      {user && game.type === "sandboxed" && <SandboxFrame game={game} onSaved={reload} />}
      {user && game.type === "external" && <ExternalLauncher game={game} />}
    </div>
  );
}
