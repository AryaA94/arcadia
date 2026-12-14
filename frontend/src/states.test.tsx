import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";

const card = (o: object) => ({
  tagline: "t", cover: "/c.svg", banner: null, entry: null, score: { mode: "linear", min: 0, max: 7, label: "points" }, status: null,
  genres: [], tags: [], features: [], releaseDate: "2026-11-17", featured: false, external: false, isFavorite: false, stats: { plays: 0, players: 0 },
  type: "verified", cadence: "daily", verified: true, ...o,
});
const HUNT = card({ key: "dummy-verified", name: "Number Hunt" });
const SIGNAL = card({ key: "signal", name: "Signal Lock", type: "sandboxed", verified: false });
const me = { id: 1, name: "Alice", email: "a@x", picture: null, friendCode: "ABC234", isGuest: false, isAdmin: false };
const FRIENDS = { code: "ABC234", friends: [{ userId: 2, name: "Ben", friendshipId: 7, todayPoints: 0, todayPlays: 0 }], incoming: [], outgoing: [] };
const EMPTY = { incoming: [], active: [], finished: [] };

type Reply = { status?: number; body: unknown };
type Handler = (url: string, init?: { method?: string; body?: string }) => Reply | unknown;
function mockApi(user: object | null, routes: Record<string, Handler> = {}) {
  const calls: string[] = [];
  const table: Record<string, Handler> = {
    "GET /api/me": () => ({ user }),
    "GET /api/auth/config": () => ({ googleClientId: null, devLogin: true }),
    "GET /api/games": () => ({ date: "2026-12-14", games: [HUNT, SIGNAL] }),
    "GET /api/friends": () => FRIENDS,
    "GET /api/blocks": () => [],
    "GET /api/challenges": () => EMPTY,
    "GET /api/feed": () => ({ items: [], days: 14 }),
    "GET /api/me/settings": () => ({ shareActivity: true }),
    "GET /api/notifications/unread-count": () => ({ unread: 0 }),
    ...routes,
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    calls.push(`${init?.method ?? "GET"} ${url}${init?.body ? ` ${init.body}` : ""}`);
    const h = table[`${init?.method ?? "GET"} ${url.split("?")[0]}`];
    const out = h ? h(url, init) : { status: 404, body: { detail: "no such thing" } };
    const r = out && typeof out === "object" && "body" in (out as object) ? (out as Reply) : { status: 200, body: out };
    return { ok: (r.status ?? 200) < 400, status: r.status ?? 200, statusText: "x", json: async () => r.body } as Response;
  }));
  return calls;
}
const renderAt = (path: string) => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
afterEach(() => vi.unstubAllGlobals());


describe("loading, error and empty states", () => {
  const down = { status: 500, body: { detail: "the server is down" } };

  it("Today shows placeholders while loading, then a retryable error", async () => {
    let fail = true;
    mockApi(me, { "GET /api/games": () => (fail ? down : { date: "2026-12-14", games: [HUNT] }) });
    renderAt("/today");
    expect(screen.getByRole("status", { name: "Loading games" })).toBeInTheDocument();
    expect(await screen.findByText("the server is down")).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findAllByText("Number Hunt")).not.toHaveLength(0);
    expect(screen.queryByText("the server is down")).not.toBeInTheDocument();
  });

  it("Arcade says so when there are no browser games, and can retry after an error", async () => {
    mockApi(me, { "GET /api/games": () => ({ date: "2026-12-14", games: [HUNT] }) });
    renderAt("/arcade");
    expect(await screen.findByText("No arcade games yet.")).toBeInTheDocument();
    cleanup();
    vi.unstubAllGlobals();
    mockApi(me, { "GET /api/games": () => down });
    renderAt("/arcade");
    expect(await screen.findByText("the server is down")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("League shows a retryable error instead of a blank page", async () => {
    mockApi(me, { "GET /api/leagues": () => down });
    renderAt("/league");
    expect(await screen.findByText("the server is down")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("League with no leagues explains how to start", async () => {
    mockApi(me, { "GET /api/leagues": () => [] });
    renderAt("/league");
    expect(await screen.findByText(/not in a league yet/)).toBeInTheDocument();
  });

  it("Friends shows a retryable error when the list can't load", async () => {
    mockApi(me, { "GET /api/friends": () => down });
    renderAt("/friends");
    expect(await screen.findByText("the server is down")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("Profile shows a retryable error for the score trace", async () => {
    mockApi(me, { "GET /api/me/scores": () => down, "GET /api/me/stats": () => ({ games: [], verifiedPlays: 0 }), "GET /api/me/progress": () => ({ eligible: false, xp: 0, level: 1, levelStartXp: 0, nextLevelXp: 100, achievements: [], earned: 0, total: 0 }) });
    renderAt("/profile");
    expect(await screen.findByText("the server is down")).toBeInTheDocument();
    expect(screen.queryByText(/Play a game and your scores draw here/)).not.toBeInTheDocument();
  });
});
