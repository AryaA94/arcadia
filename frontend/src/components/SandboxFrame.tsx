import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import type { Game } from "@hub/types";
import { Bridge } from "../sandbox/bridge";
import { useAuth } from "../useAuth";

/** Runs a browser game with no access to the hub: scripts only, no cookies, no network (the server also sets a CSP). */
export function SandboxFrame({ game, onSaved }: { game: Game; onSaved: () => void }) {
  const { user } = useAuth();
  const frame = useRef<HTMLIFrameElement>(null);
  const signedIn = useRef(false);
  signedIn.current = user !== null;
  const storageKey = useRef("");
  storageKey.current = `arcadia:save:${game.key}:${user?.id ?? "guest"}`;
  const [last, setLast] = useState<{ ok: boolean; points?: number; error?: string } | null>(null);

  const bridge = useMemo(
    () =>
      new Bridge({
        frameWindow: () => frame.current?.contentWindow ?? null,
        signedIn: () => signedIn.current,
        startRun: async () => (await api<{ runId: string }>(`/api/arcade/${game.key}/runs`, { method: "POST" })).runId,
        submit: (runId, raw, details) => api<{ points: number }>(`/api/arcade/${game.key}/runs/${runId}/score`, { method: "POST", body: { raw, details } }),
        storage: {
          // Kept in this browser, apart for each game and each player, so one person's saves never reach another's.
          load: () => {
            try {
              const raw = JSON.parse(localStorage.getItem(storageKey.current) ?? "{}");
              return raw && typeof raw === "object" ? (raw as Record<string, string>) : {};
            } catch {
              return {};
            }
          },
          save: (data) => {
            try {
              localStorage.setItem(storageKey.current, JSON.stringify(data));
            } catch {
              /* storage full or blocked: the game still works, it just won't remember */
            }
          },
        },
        onResult: (r) => {
          setLast(r);
          if (r.ok) onSaved();
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [game.key],
  );

  useEffect(() => {
    const handler = (e: MessageEvent) => void bridge.onMessage(e);
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, [bridge]);

  // On a phone the game starts partly under the fixed tab bar, with its own buttons out of reach. The scroll margin
  // below keeps it clear of the bar; "nearest" does nothing when the whole game is already in view.
  useEffect(() => {
    frame.current?.scrollIntoView?.({ block: "nearest" }); // braces matter: newer browsers return a promise, which React would take for a cleanup
  }, [game.key]);

  return (
    <div className="flex flex-col gap-3">
      <iframe
        ref={frame}
        key={`${game.key}:${user?.id ?? 0}`}
        title={game.name}
        src={game.entry ?? undefined}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        className="card block h-[min(70vh,520px)] w-full scroll-mb-20 md:scroll-mb-4"
      />
      <div className="card flex flex-wrap items-center gap-3 p-3 text-sm" aria-live="polite">
        <span className="chip chip-unverified">Unverified</span>
        {last === null && <span className="text-dim">{user ? "Your score is saved when the game reports it. It won't count in leagues." : "Sign in to save scores."}</span>}
        {last?.ok && <span className="text-amber">Saved: {last.points}/100. Shown on your profile, not counted in leagues.</span>}
        {last && !last.ok && <span className="text-fault">Not saved: {last.error}</span>}
      </div>
    </div>
  );
}
