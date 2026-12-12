/**
 * The hub's side of the browser-game SDK.
 *
 * A game runs in <iframe sandbox="allow-scripts">, so it has no cookies and can't call the API.
 * It only posts messages, and this bridge, which holds the session, turns them into API calls.
 * Anything a game reports is saved as unverified by the server; this just relays it.
 */
export const PROTOCOL = 1;

export interface BridgeDeps {
  /** The iframe's window, or null if it has gone. */
  frameWindow: () => Window | null;
  signedIn: () => boolean;
  startRun: () => Promise<string>;
  submit: (runId: string, raw: number, details: Record<string, unknown> | null) => Promise<{ points: number }>;
  onResult?: (r: { ok: boolean; points?: number; error?: string }) => void;
}

export class Bridge {
  private runId: string | null = null;
  constructor(private deps: BridgeDeps) {}

  private post(msg: Record<string, unknown>) {
    // A sandboxed frame's origin is opaque, so '*' is the only possible target. Nothing secret is sent.
    this.deps.frameWindow()?.postMessage({ nf: PROTOCOL, ...msg }, "*");
  }

  private async newRun() {
    this.runId = null;
    if (!this.deps.signedIn()) return;
    try {
      this.runId = await this.deps.startRun();
    } catch {
      this.runId = null;
    }
  }

  private async announce() {
    await this.newRun();
    this.post({ type: "init", canSave: this.runId !== null });
  }

  /** Feed every window 'message' event here. Anything not from our own iframe is ignored. */
  async onMessage(ev: { source: unknown; origin: string; data: unknown }): Promise<void> {
    const frame = this.deps.frameWindow();
    // Source identity is the real check. A sandboxed document's origin is the string "null".
    if (!frame || ev.source !== frame || ev.origin !== "null") return;
    const m = ev.data as { nf?: number; type?: string; id?: number; raw?: unknown; details?: unknown } | null;
    if (!m || typeof m !== "object" || m.nf !== PROTOCOL) return;

    if (m.type === "ready") {
      await this.announce();
    } else if (m.type === "score" && typeof m.id === "number") {
      const reply = (r: { ok: boolean; points?: number; error?: string }) => {
        this.post({ type: "result", id: m.id, ...r });
        this.deps.onResult?.(r);
      };
      if (typeof m.raw !== "number" || !Number.isFinite(m.raw)) return reply({ ok: false, error: "that isn't a valid score" });
      if (!this.deps.signedIn() || this.runId === null) return reply({ ok: false, error: "sign in to save scores" });
      const details = m.details && typeof m.details === "object" ? (m.details as Record<string, unknown>) : null;
      const run = this.runId;
      this.runId = null; // one score per run, whatever happens next
      try {
        const { points } = await this.deps.submit(run, m.raw, details);
        reply({ ok: true, points });
      } catch (e) {
        reply({ ok: false, error: e instanceof Error ? e.message : "not saved" });
      }
      await this.announce(); // a fresh run, so the game can be played again
    }
  }
}
