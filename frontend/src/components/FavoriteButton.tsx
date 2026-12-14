import { Heart } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { useAuth } from "../useAuth";

/** Star a game for your library. Someone not signed in becomes a guest first, the same as when they press Play. */
export function FavoriteButton({ gameKey, name, initial, onChange }: { gameKey: string; name: string; initial: boolean; onChange?: (on: boolean) => void }) {
  const { user, signInAsGuest } = useAuth();
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    setBusy(true);
    setError(null);
    try {
      if (!user) await signInAsGuest();
      await api(`/api/favorites/${gameKey}`, { method: on ? "DELETE" : "PUT" });
      setOn(!on);
      onChange?.(!on);
    } catch (e) {
      setError(e instanceof Error ? e.message : "couldn't save that");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <button className="btn btn-quiet" aria-pressed={on} onClick={toggle} disabled={busy}>
        <Heart size={16} aria-hidden="true" className={on ? "fill-current text-fault" : ""} />
        {on ? "In favorites" : "Add to favorites"}
        <span className="sr-only"> {name}</span>
      </button>
      {error && <p role="alert" className="text-sm text-fault">{error}</p>}
    </div>
  );
}
