/**
 * The hub's side of the browser-game SDK.
 *
 * A game runs in <iframe sandbox="allow-scripts">, so it has no cookies and can't call the API.
 * It only posts messages, and this bridge, which holds the session, turns them into API calls.
 * Anything a game reports is saved as unverified by the server; this just relays it.
 */
export const PROTOCOL = 1;

/** What a game may keep for itself: a small string-to-string map, like localStorage. */
export const STORAGE_MAX_BYTES = 256 * 1024;
export const STORAGE_MAX_KEY = 128;

export interface BridgeDeps {
  /** The iframe's window, or null if it has gone. */
  frameWindow: () => Window | null;
  signedIn: () => boolean;
  startRun: () => Promise<string>;
  submit: (runId: string, raw: number, details: Record<string, unknown> | null) => Promise<{ points: number }>;
  onResult?: (r: { ok: boolean; points?: number; error?: string }) => void;
  /** Where the game's saved data lives (the hub's own localStorage, namespaced by game and player). */
  storage?: { load: () => Record<string, string>; save: (data: Record<string, string>) => void };
}

const size = (data: Record<string, string>) => Object.entries(data).reduce((n, [k, v]) => n + k.length + v.length, 0);

export class Bridge {
  private runId: string | null = null;
  constructor(private deps: BridgeDeps) {}

  private post(msg: Record<string, unknown>) {
    // A sandboxed frame's origin is opaque, so '*' is the only possible target. Nothing secret is sent.
    this.deps.frameWindow()?.postMessage({ nf: PROTOCOL, ...msg }, "*");
  }

  private data: Record<string, string> | null = null;

  private saved(): Record<string, string> {
    if (this.data === null) this.data = this.deps.storage?.load() ?? {};
    return this.data;
  }

  /** Apply one change from the game. Anything malformed or over the cap is ignored, so a game can't fill the disk. */
  private store(m: { op?: unknown; key?: unknown; value?: unknown }) {
    if (!this.deps.storage) return;
    const data = this.saved();
    if (m.op === "clear") {
      this.data = {};
    } else if (typeof m.key === "string" && m.key.length > 0 && m.key.length <= STORAGE_MAX_KEY) {
      if (m.op === "remove") {
        delete data[m.key];
      } else if (m.op === "set" && typeof m.value === "string") {
        const next = { ...data, [m.key]: m.value };
        if (size(next) > STORAGE_MAX_BYTES) return;
        this.data = next;
      } else {
        return;
      }
    } else {
      return;
    }
    this.deps.storage.save(this.data!);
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
    this.post({ type: "init", canSave: this.runId !== null, storage: this.saved() });
  }

  /** Feed every window 'message' event here. Anything not from our own iframe is ignored. */
  async onMessage(ev: { source: unknown; origin: string; data: unknown }): Promise<void> {
    const frame = this.deps.frameWindow();
    // Source identity is the real check. A sandboxed document's origin is the string "null".
    if (!frame || ev.source !== frame || ev.origin !== "null") return;
    const m = ev.data as { nf?: number; type?: string; id?: number; raw?: unknown; details?: unknown; op?: unknown; key?: unknown; value?: unknown } | null;
    if (!m || typeof m !== "object" || m.nf !== PROTOCOL) return;

    if (m.type === "storage") {
      this.store(m);
    } else if (m.type === "ready") {
      this.data = null; // a freshly loaded frame: read what is saved now, which may belong to a different player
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
