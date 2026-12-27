import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";

const card = (o: object) => ({
  tagline: "A tagline", cover: "/c.svg", banner: null, entry: null, score: { mode: "linear", min: 0, max: 7, label: "points" }, status: null,
  genres: ["puzzle"], tags: [], features: [], releaseDate: "2026-11-17", featured: false, external: false, isFavorite: false, stats: { plays: 0, players: 0 },
  type: "verified", cadence: "daily", verified: true, ...o,
});
const WESTERN = card({ key: "westerndle", name: "Westerndle", type: "external", external: true, featured: true, banner: "/b.svg", stats: { plays: 12, players: 4 } });
const SIGNAL = card({ key: "signal", name: "Signal Lock", type: "sandboxed", verified: false, cadence: "anytime", genres: ["arcade"] });
const FACETS = { genres: [{ id: "puzzle", label: "Puzzle", count: 1 }, { id: "arcade", label: "Arcade", count: 1 }], features: [{ id: "sound", count: 1 }], cadence: { daily: 1, anytime: 1 }, type: {} };
const STORE = {
  date: "2026-12-14", total: 2, featured: [WESTERN, SIGNAL], recentlyAdded: [SIGNAL], popular: [WESTERN], trending: [], recommended: [], recentlyPlayed: [], collections: [{ id: "daily", name: "Daily challenges", description: "One a day.", games: [WESTERN] }],
};
const me = { id: 1, name: "Alice", email: "a@x", picture: null, friendCode: "ABC234", isGuest: false, isAdmin: false };

const BOARDS = { verified: true, note: null, boards: [
  { id: "best", label: "Best score", metric: "best", unit: "points", higherIsBetter: true, periods: ["today", "week", "month", "all"] },
  { id: "streak", label: "Current win streak", metric: "streak", unit: "days", higherIsBetter: true, periods: ["all"] },
] };
const BOARD_PAGE = { items: [
  { rank: 1, userId: 2, name: "Ben", picture: null, value: 86, plays: 3, isYou: false },
  { rank: 2, userId: 1, name: "Alice", picture: null, value: 71, plays: 2, isYou: true },
], total: 2, page: 1, pages: 1, you: { rank: 2, value: 71, plays: 2 }, signedIn: true, period: "all", verified: true };

type Reply = { status?: number; body: unknown };
/** Answers by "METHOD path" (query string ignored); the most specific handler wins. Records every call, query included. */
function mockApi(user: object | null, routes: Record<string, (url: string, init?: { method?: string; body?: string }) => Reply | unknown> = {}) {
  const calls: string[] = [];
  const table: Record<string, (url: string, init?: { method?: string; body?: string }) => Reply | unknown> = {
    "GET /api/me": () => ({ user }),
    "GET /api/auth/config": () => ({ googleClientId: null, devLogin: true }),
    "GET /api/games": () => ({ date: "2026-12-14", games: [WESTERN, SIGNAL] }),
    "GET /api/friends": () => ({ code: "ABC234", friends: [], incoming: [], outgoing: [] }),
    "GET /api/store": () => STORE,
    "GET /api/games/westerndle/leaderboards": () => BOARDS,
    "GET /api/games/westerndle/leaderboard": () => BOARD_PAGE,
    "GET /api/catalog": () => ({ items: [WESTERN, SIGNAL], total: 2, page: 1, pages: 1, facets: FACETS, sort: "featured" }),
    ...routes,
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    calls.push(`${init?.method ?? "GET"} ${url}${init?.body ? ` ${init.body}` : ""}`);
    const h = table[`${init?.method ?? "GET"} ${url.split("?")[0]}`];
    const out = h ? h(url, init) : { status: 404, body: { detail: "no such game" } };
    const r = out && typeof out === "object" && "body" in (out as object) ? (out as Reply) : { status: 200, body: out };
    return { ok: (r.status ?? 200) < 400, status: r.status ?? 200, statusText: "x", json: async () => r.body } as Response;
  }));
  return calls;
}
const renderAt = (path: string) => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
afterEach(() => vi.unstubAllGlobals());

describe("store front page", () => {
  it("shows the carousel and only the shelves that have games", async () => {
    mockApi(me);
    renderAt("/");
    const carousel = await screen.findByRole("region", { name: "Featured games" });
    expect(within(carousel).getByRole("heading", { name: "Westerndle" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Popular this month" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Daily challenges" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Trending this week" })).not.toBeInTheDocument(); // empty shelves aren't drawn
    expect(screen.queryByRole("region", { name: "Recommended for you" })).not.toBeInTheDocument();
  });

  it("cards open the game's page, not the game", async () => {
    mockApi(me);
    renderAt("/");
    const shelf = await screen.findByRole("region", { name: "Popular this month" });
    expect(within(shelf).getByRole("link", { name: "Westerndle" })).toHaveAttribute("href", "/game/westerndle");
  });

  it("the carousel steps with its buttons and can be paused", async () => {
    mockApi(me);
    renderAt("/");
    const carousel = await screen.findByRole("region", { name: "Featured games" });
    await userEvent.click(within(carousel).getByRole("button", { name: "Next featured game" }));
    expect(within(carousel).getByRole("heading", { name: "Signal Lock" })).toBeInTheDocument();
    await userEvent.click(within(carousel).getByRole("button", { name: "Pause rotating" }));
    expect(within(carousel).getByRole("button", { name: "Start rotating" })).toBeInTheDocument();
  });

  it("says so when there are no games, and offers a retry after an error", async () => {
    mockApi(me, { "GET /api/store": () => ({ ...STORE, total: 0, featured: [] }) });
    renderAt("/");
    expect(await screen.findByText("There are no games here yet.")).toBeInTheDocument();
    vi.unstubAllGlobals();
    let fail = true;
    mockApi(me, { "GET /api/store": () => (fail ? { status: 500, body: { detail: "the store is down" } } : STORE) });
    renderAt("/");
    expect(await screen.findByText("the store is down")).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("region", { name: "Featured games" })).toBeInTheDocument();
  });
});

describe("browse and search", () => {
  it("typing in the search box searches the whole catalogue through the server", async () => {
    const calls = mockApi(me);
    renderAt("/");
    await screen.findByRole("region", { name: "Featured games" });
    await userEvent.type(screen.getAllByRole("searchbox", { name: "Search games" })[0], "west");
    await waitFor(() => expect(calls.some((c) => c.startsWith("GET /api/catalog?") && c.includes("q=west"))).toBe(true));
    expect(await screen.findByRole("heading", { name: "Browse" })).toBeInTheDocument();
  });

  it("filters by genre through the server and can clear them", async () => {
    const calls = mockApi(me);
    renderAt("/browse");
    await userEvent.click(await screen.findByRole("button", { name: /Puzzle/ }));
    await waitFor(() => expect(calls.some((c) => c.includes("genre=puzzle"))).toBe(true));
    await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByRole("button", { name: "All genres" })).toHaveAttribute("aria-pressed", "true");
  });

  it("an empty result is explained, with a way back", async () => {
    mockApi(me, { "GET /api/catalog": (url) => ({ items: [], total: 0, page: 1, pages: 1, facets: FACETS, sort: "relevance", q: url }) });
    renderAt("/browse?q=zzzz");
    expect(await screen.findByText("No games match.")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Clear filters" }).length).toBeGreaterThan(0);
  });

  it("pages through results", async () => {
    const calls = mockApi(me, { "GET /api/catalog": () => ({ items: [WESTERN], total: 30, page: 1, pages: 2, facets: FACETS, sort: "featured" }) });
    renderAt("/browse");
    await userEvent.click(await screen.findByRole("button", { name: "Next" }));
    await waitFor(() => expect(calls.some((c) => c.includes("page=2"))).toBe(true));
  });
});

const DETAIL = {
  ...WESTERN, description: "A daily game about buildings.", genres: [{ id: "puzzle", label: "Puzzle" }], features: ["keyboard"], tags: ["campus"],
  developer: { name: "AryaA94", url: "https://github.com/AryaA94" }, version: null, screenshots: ["/s1.png"], personal: null, similar: [SIGNAL],
  stats: { plays: 12, players: 4, players30: 4 },
};

describe("game page", () => {
  it("shows the manifest's facts and the real play counts", async () => {
    mockApi(me, { "GET /api/games/westerndle/detail": () => DETAIL });
    renderAt("/game/westerndle");
    expect(await screen.findByRole("heading", { name: "Westerndle" })).toBeInTheDocument();
    expect(screen.getByText("A daily game about buildings.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "AryaA94" })).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByRole("img", { name: "Westerndle screenshot 1" })).toBeInTheDocument();
    expect(screen.getByText("by 4 players")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Similar games" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Play Westerndle/ })).toHaveAttribute("href", "/play/westerndle");
  });

  it("says plainly when nobody has finished it yet and hides empty sections", async () => {
    mockApi(me, { "GET /api/games/westerndle/detail": () => ({ ...DETAIL, stats: { plays: 0, players: 0, players30: 0 }, screenshots: [], similar: [], description: "" }) });
    renderAt("/game/westerndle");
    expect(await screen.findByText("None yet")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Screenshots" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Similar games" })).not.toBeInTheDocument();
  });

  it("favorites toggle through the server", async () => {
    const calls = mockApi(me, {
      "GET /api/games/westerndle/detail": () => DETAIL,
      "PUT /api/favorites/westerndle": () => ({ key: "westerndle", isFavorite: true }),
      "DELETE /api/favorites/westerndle": () => ({ key: "westerndle", isFavorite: false }),
    });
    renderAt("/game/westerndle");
    const btn = await screen.findByRole("button", { name: /Add to favorites/ });
    await userEvent.click(btn);
    expect(await screen.findByRole("button", { name: /In favorites/ })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: /In favorites/ }));
    expect(await screen.findByRole("button", { name: /Add to favorites/ })).toBeInTheDocument();
    expect(calls).toContain("PUT /api/favorites/westerndle");
    expect(calls).toContain("DELETE /api/favorites/westerndle");
  });

  it("a visitor who favorites becomes a guest first", async () => {
    const calls = mockApi(null, {
      "GET /api/games/westerndle/detail": () => DETAIL,
      "POST /api/auth/guest": () => ({ user: { id: 9, name: "Guest 1", email: null, picture: null, friendCode: "GGG222", isGuest: true } }),
      "PUT /api/favorites/westerndle": () => ({ key: "westerndle", isFavorite: true }),
    });
    renderAt("/game/westerndle");
    await userEvent.click(await screen.findByRole("button", { name: /Add to favorites/ }));
    await screen.findByRole("button", { name: /In favorites/ });
    expect(calls.indexOf("POST /api/auth/guest")).toBeLessThan(calls.indexOf("PUT /api/favorites/westerndle"));
  });

  it("an unknown or hidden game is a clear not-found page", async () => {
    mockApi(me);
    renderAt("/game/ghost");
    // The page loads again once the player is known, so look and check at the same moment instead of keeping the element.
    await waitFor(() => expect(screen.getByRole("heading", { name: "Game not found" })).toBeInTheDocument(), { timeout: 4000 });
  });
});

describe("library", () => {
  const withP = (g: object) => ({ ...g, personal: { plays: 2, best: 71, lastPlayedAt: new Date().toISOString() } });
  const LIB = {
    continuePlaying: [withP(SIGNAL)], recentlyPlayed: [withP(WESTERN)], favorites: [withP(WESTERN)],
    history: { items: [{ id: 1, game: "westerndle", name: "Westerndle", playedOn: "2026-12-13", raw: 6, points: 86, verified: true }], total: 1, page: 1, pages: 1 },
  };

  it("shows continue playing, recents, favorites and history", async () => {
    mockApi(me, { "GET /api/library": () => LIB });
    renderAt("/library");
    expect(await screen.findByRole("region", { name: "Continue playing" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Recently played" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Favorites" })).toBeInTheDocument();
    const history = screen.getByRole("region", { name: "Play history" });
    expect(within(history).getByText("86")).toBeInTheDocument();
    expect(screen.getAllByText(/Played today · best 71/).length).toBeGreaterThan(0);
  });

  it("is friendly when empty, and asks a visitor to start playing or sign in", async () => {
    mockApi(me, { "GET /api/library": () => ({ continuePlaying: [], recentlyPlayed: [], favorites: [], history: { items: [], total: 0, page: 1, pages: 1 } }) });
    renderAt("/library");
    expect(await screen.findByText("Nothing here yet.")).toBeInTheDocument();
    vi.unstubAllGlobals();
    mockApi(null);
    renderAt("/library");
    expect((await screen.findAllByRole("heading", { name: "Your library" })).length).toBeGreaterThan(0);
  });
});

describe("admin games", () => {
  const ROWS = [{ key: "westerndle", name: "Westerndle", type: "external", cadence: "daily", enabled: true, featured: true, featuredOverride: null, manifestFeatured: true, plays: 3, plays7: 2, plays30: 3, players: 2, launches30: 5, favorites: 1 }];
  it("hides a game and pins another through the server", async () => {
    const calls = mockApi({ ...me, isAdmin: true }, {
      "GET /api/admin/overview": () => ({ users: 1, guests: 0, suspended: 0, scoresLast7Days: 0, invalidatedScores: 0, openReports: 0 }),
      "GET /api/admin/reports": () => ({ items: [], total: 0, page: 1, pages: 1 }),
      "GET /api/admin/games": () => ({ items: ROWS, errors: {} }),
      "PATCH /api/admin/games/westerndle": () => ({ key: "westerndle" }),
    });
    renderAt("/admin");
    await userEvent.click(await screen.findByRole("tab", { name: "Games" }));
    expect(await screen.findByText(/3 finished plays/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Hide from players" }));
    await waitFor(() => expect(calls).toContain('PATCH /api/admin/games/westerndle {"enabled":false}'));
    await userEvent.click(screen.getByRole("button", { name: "Unpin from carousel" }));
    await waitFor(() => expect(calls).toContain('PATCH /api/admin/games/westerndle {"featured":false}'));
  });
});

describe("leaderboard on a game page", () => {
  const withDetail = (extra: Record<string, () => unknown> = {}) => mockApi(me, { "GET /api/games/westerndle/detail": () => DETAIL, ...extra });

  it("ranks players with you highlighted, and the period and board are choosable", async () => {
    const calls = withDetail();
    renderAt("/game/westerndle");
    const lb = await screen.findByRole("region", { name: "Leaderboard" });
    const rows = await within(lb).findAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Ben");
    expect(rows[1]).toHaveTextContent("Alice");
    expect(rows[1]).toHaveTextContent("you");
    await userEvent.click(within(lb).getByRole("tab", { name: "This week" }));
    await waitFor(() => expect(calls.some((c) => c.includes("leaderboard?board=best&period=week"))).toBe(true));
    await userEvent.click(within(lb).getByRole("tab", { name: "Friends" }));
    await waitFor(() => expect(calls.some((c) => c.includes("scope=friends"))).toBe(true));
    await userEvent.selectOptions(within(lb).getByRole("combobox"), "streak");
    await waitFor(() => expect(calls.some((c) => c.includes("board=streak&period=all"))).toBe(true));
    expect(within(lb).queryByRole("tab", { name: "Today" })).not.toBeInTheDocument(); // streaks only run over all time
  });

  it("explains an empty board, and tells guests they aren't listed", async () => {
    withDetail({ "GET /api/games/westerndle/leaderboard": () => ({ ...BOARD_PAGE, items: [], total: 0, you: null, signedIn: false }) });
    renderAt("/game/westerndle");
    expect(await screen.findByText(/Nobody has a result on this board yet/)).toBeInTheDocument();
    expect(screen.getByText(/Sign in to appear on leaderboards/)).toBeInTheDocument();
  });
});

describe("progress", () => {
  const PROGRESS = {
    eligible: true, xp: 130, level: 2, levelStartXp: 100, nextLevelXp: 300, earned: 1, total: 2,
    achievements: [
      { id: "global:first-steps", name: "First steps", description: "Finish a verified game.", xp: 20, game: null, gameName: null, earned: true, earnedAt: "2026-12-14T10:00:00+00:00" },
      { id: "global:perfect", name: "Perfect", description: "Earn 100 points in any verified game.", xp: 40, game: null, gameName: null, earned: false, earnedAt: null },
    ],
  };

  it("the profile shows level, XP towards the next level, and earned and locked achievements", async () => {
    mockApi(me, { "GET /api/me/progress": () => PROGRESS, "GET /api/me/scores": () => [], "GET /api/me/stats": () => ({ games: [], verifiedPlays: 0 }) });
    renderAt("/profile");
    const card = await screen.findByRole("region", { name: "Progress" });
    expect(within(card).getByTestId("level")).toHaveTextContent("2");
    expect(within(card).getByText("170 XP to level 3")).toBeInTheDocument();
    expect(within(card).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "15");
    expect(within(card).getByText("1 of 2")).toBeInTheDocument();
    expect(within(card).getByText("First steps")).toBeInTheDocument();
    expect(within(card).getByText("(locked)")).toBeInTheDocument();
  });

  it("a guest is told how to start earning", async () => {
    mockApi({ ...me, isGuest: true }, { "GET /api/me/progress": () => ({ ...PROGRESS, eligible: false, achievements: [] }), "GET /api/me/scores": () => [], "GET /api/me/stats": () => ({ games: [], verifiedPlays: 0 }) });
    renderAt("/profile");
    expect(await screen.findByText(/Sign in to earn XP and achievements/)).toBeInTheDocument();
  });

  it("a game page lists its achievements with real earn counts", async () => {
    mockApi(me, {
      "GET /api/games/westerndle/detail": () => DETAIL,
      "GET /api/games/westerndle/achievements": () => ({ players: 4, achievements: [{ id: "westerndle:sharp", name: "Sharp eye", description: "Score 86 or more.", xp: 25, earned: false, earnedBy: 3 }] }),
    });
    renderAt("/game/westerndle");
    const sec = await screen.findByRole("region", { name: "Achievements" });
    expect(within(sec).getByText("Sharp eye")).toBeInTheDocument();
    expect(within(sec).getByText(/Earned by 3 \(Sharp eye\) of 4 players/)).toBeInTheDocument();
  });
});
