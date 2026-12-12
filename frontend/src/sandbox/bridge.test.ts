import { describe, expect, it, vi } from "vitest";
import { Bridge, PROTOCOL, STORAGE_MAX_BYTES } from "./bridge";

function setup(over: Partial<{ signedIn: boolean; submit: () => Promise<{ points: number }>; saved: Record<string, string> }> = {}) {
  const frame = { postMessage: vi.fn() } as unknown as Window;
  let n = 0;
  const startRun = vi.fn(async () => `run-${++n}`);
  const submit = vi.fn(over.submit ?? (async () => ({ points: 42 })));
  const onResult = vi.fn();
  let disk: Record<string, string> = over.saved ?? {};
  const save = vi.fn((d: Record<string, string>) => { disk = d; });
  const bridge = new Bridge({ frameWindow: () => frame, signedIn: () => over.signedIn ?? true, startRun, submit, onResult, storage: { load: () => disk, save } });
  const send = (data: unknown, o: { source?: unknown; origin?: string } = {}) =>
    bridge.onMessage({ source: "source" in o ? o.source : frame, origin: o.origin ?? "null", data });
  const posted = () => (frame.postMessage as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]);
  return { bridge, frame, send, startRun, submit, onResult, posted, save, disk: () => disk };
}
const msg = (type: string, extra = {}) => ({ nf: PROTOCOL, type, ...extra });

describe("sandbox bridge", () => {
  it("answers ready with a run when signed in", async () => {
    const t = setup();
    await t.send(msg("ready"));
    expect(t.startRun).toHaveBeenCalledOnce();
    expect(t.posted()).toEqual([{ nf: 1, type: "init", canSave: true, storage: {} }]);
  });

  it("tells a signed-out game it can't save, and starts no run", async () => {
    const t = setup({ signedIn: false });
    await t.send(msg("ready"));
    expect(t.startRun).not.toHaveBeenCalled();
    expect(t.posted()[0]).toMatchObject({ type: "init", canSave: false });
    await t.send(msg("score", { id: 1, raw: 5 }));
    expect(t.submit).not.toHaveBeenCalled();
    expect(t.posted()[1]).toMatchObject({ type: "result", id: 1, ok: false });
  });

  it("ignores messages from any other window or origin", async () => {
    const t = setup();
    await t.send(msg("ready"), { source: {} });
    await t.send(msg("ready"), { origin: "https://evil.example" });
    await t.send(msg("ready"), { origin: "http://localhost:5173" });
    expect(t.startRun).not.toHaveBeenCalled();
    expect(t.posted()).toEqual([]);
  });

  it("ignores malformed messages", async () => {
    const t = setup();
    for (const data of [null, "hello", 7, {}, { nf: 2, type: "ready" }, { type: "ready" }]) await t.send(data);
    expect(t.startRun).not.toHaveBeenCalled();
  });

  it("submits a score for the run and replies with the points", async () => {
    const t = setup();
    await t.send(msg("ready"));
    await t.send(msg("score", { id: 7, raw: 33, details: { combo: 2 } }));
    expect(t.submit).toHaveBeenCalledWith("run-1", 33, { combo: 2 });
    expect(t.posted()).toContainEqual({ nf: 1, type: "result", id: 7, ok: true, points: 42 });
    expect(t.onResult).toHaveBeenCalledWith({ ok: true, points: 42 });
  });

  it("opens a fresh run after a score, and a run takes only one score", async () => {
    const t = setup();
    await t.send(msg("ready"));
    await t.send(msg("score", { id: 1, raw: 1 }));
    expect(t.startRun).toHaveBeenCalledTimes(2);
    await t.send(msg("score", { id: 2, raw: 2 }));
    expect(t.submit.mock.calls.map((c: unknown[]) => c[0])).toEqual(["run-1", "run-2"]);
  });

  it("rejects scores that aren't finite numbers without calling the server", async () => {
    const t = setup();
    await t.send(msg("ready"));
    for (const raw of ["12", NaN, Infinity, null, undefined]) await t.send(msg("score", { id: 3, raw }));
    expect(t.submit).not.toHaveBeenCalled();
  });

  it("passes the server's refusal back to the game", async () => {
    const t = setup({ submit: async () => { throw new Error("score must be between 0 and 60"); } });
    await t.send(msg("ready"));
    await t.send(msg("score", { id: 4, raw: 999 }));
    expect(t.posted()).toContainEqual({ nf: 1, type: "result", id: 4, ok: false, error: "score must be between 0 and 60" });
  });

  describe("saved data", () => {
    it("sends what is saved along with init", async () => {
      const t = setup({ saved: { stats: "abc" } });
      await t.send(msg("ready"));
      expect(t.posted()[0]).toMatchObject({ type: "init", storage: { stats: "abc" } });
    });

    it("saves what the game writes, removes and clears", async () => {
      const t = setup();
      await t.send(msg("ready"));
      await t.send(msg("storage", { op: "set", key: "a", value: "1" }));
      await t.send(msg("storage", { op: "set", key: "b", value: "2" }));
      expect(t.disk()).toEqual({ a: "1", b: "2" });
      await t.send(msg("storage", { op: "remove", key: "a" }));
      expect(t.disk()).toEqual({ b: "2" });
      await t.send(msg("storage", { op: "clear" }));
      expect(t.disk()).toEqual({});
    });

    it("keeps writes made before the next init, and rereads when a frame reloads", async () => {
      const t = setup({ saved: { x: "old" } });
      await t.send(msg("ready"));
      await t.send(msg("storage", { op: "set", key: "x", value: "new" }));
      await t.send(msg("score", { id: 1, raw: 1 })); // re-announces without rereading the disk
      expect(t.posted().filter((m) => m.type === "init").pop()).toMatchObject({ storage: { x: "new" } });
    });

    it("ignores malformed or oversized writes", async () => {
      const t = setup();
      await t.send(msg("ready"));
      await t.send(msg("storage", { op: "set", key: "", value: "1" }));
      await t.send(msg("storage", { op: "set", key: "k".repeat(129), value: "1" }));
      await t.send(msg("storage", { op: "set", key: "n", value: 5 }));
      await t.send(msg("storage", { op: "explode", key: "n", value: "5" }));
      await t.send(msg("storage", { op: "set", key: "big", value: "x".repeat(STORAGE_MAX_BYTES + 1) }));
      expect(t.save).not.toHaveBeenCalled();
      await t.send(msg("storage", { op: "set", key: "ok", value: "fine" }));
      expect(t.disk()).toEqual({ ok: "fine" });
    });

    it("only listens to its own frame", async () => {
      const t = setup();
      await t.send(msg("storage", { op: "set", key: "a", value: "1" }), { source: {} });
      expect(t.save).not.toHaveBeenCalled();
    });
  });
});
