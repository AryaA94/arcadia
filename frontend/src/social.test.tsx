import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { describe as describeNotification } from "./pages/Notifications";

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
const row = (o: object) => ({ id: 5, game: "dummy-verified", gameName: "Number Hunt", day: "2026-12-14", status: "pending", direction: "incoming", opponent: { userId: 2, name: "Ben" }, yourPoints: null, theirPoints: null, outcome: null, ...o });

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

describe("notification bell", () => {
  it("shows the unread count for members and links to the list", async () => {
    mockApi(me, { "GET /api/notifications/unread-count": () => ({ unread: 3 }) });
    renderAt("/today");
    const bell = await screen.findByRole("link", { name: "Notifications, 3 unread" });
    expect(bell).toHaveAttribute("href", "/notifications");
    expect(within(bell).getByTestId("unread-badge")).toHaveTextContent("3");
  });

  it("has no badge when nothing is unread, and guests and visitors don't poll at all", async () => {
    mockApi(me);
    renderAt("/today");
    expect(await screen.findByRole("link", { name: "Notifications" })).toBeInTheDocument();
    expect(screen.queryByTestId("unread-badge")).not.toBeInTheDocument();
    cleanup();
    vi.unstubAllGlobals();
    const calls = mockApi({ ...me, isGuest: true });
    renderAt("/today");
    await screen.findByRole("link", { name: "Your profile" });
    expect(screen.queryByRole("link", { name: /Notifications/ })).not.toBeInTheDocument();
    expect(calls.some((c) => c.includes("unread-count"))).toBe(false);
  });
});

describe("notifications page", () => {
  const items = [
    { id: 2, kind: "friend_request", data: { name: "Ben" }, at: "2026-12-14T10:00:00Z", read: false },
    { id: 1, kind: "challenge_result", data: { opponent: "Ben", gameName: "Number Hunt", status: "done", outcome: "won", yourPoints: 80, theirPoints: 60 }, at: "2026-12-13T10:00:00Z", read: true },
  ];

  it("lists what happened in plain words and marks things read", async () => {
    const calls = mockApi(me, { "GET /api/notifications": () => ({ unread: 1, total: 2, page: 1, pages: 1, items }), "POST /api/notifications/read": () => ({ marked: 1 }) });
    renderAt("/notifications");
    expect(await screen.findByText("Ben sent you a friend request.")).toBeInTheDocument();
    expect(screen.getByText("You won your Number Hunt challenge with Ben, 80 to 60.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Mark read: Ben sent you/ }));
    expect(calls).toContain('POST /api/notifications/read {"ids":[2]}');
    await userEvent.click(screen.getByRole("button", { name: "Mark all read" }));
    expect(calls).toContain("POST /api/notifications/read {}");
    expect(calls.filter((c) => c.includes("unread-count")).length).toBeGreaterThan(1); // the bell refreshed at once
  });

  it("says so when empty, and asks guests to sign in", async () => {
    mockApi(me, { "GET /api/notifications": () => ({ unread: 0, total: 0, page: 1, pages: 1, items: [] }) });
    renderAt("/notifications");
    expect(await screen.findByText(/Nothing yet/)).toBeInTheDocument();
    cleanup();
    vi.unstubAllGlobals();
    mockApi({ ...me, isGuest: true });
    renderAt("/notifications");
    expect(await screen.findByText("Create a free account")).toBeInTheDocument();
  });

  it("writes every kind of notification as text, never as markup", () => {
    expect(describeNotification({ id: 1, kind: "achievement", data: { achievement: "<b>x</b>", game: "G", xp: 20 }, at: "", read: false }).text).toBe('You unlocked "<b>x</b>" in G (+20 XP).');
    expect(describeNotification({ id: 1, kind: "challenge_result", data: { opponent: "Ben", gameName: "G", status: "expired" }, at: "", read: false }).text).toMatch(/ran out/);
    expect(describeNotification({ id: 1, kind: "mystery", data: {}, at: "", read: false }).text).toBe("Something happened.");
  });
});

describe("challenges on the friends page", () => {
  it("offers only verified games when challenging a friend, and sends the challenge", async () => {
    const calls = mockApi(me, { "POST /api/challenges": () => row({ status: "pending", direction: "outgoing" }) });
    renderAt("/friends");
    await userEvent.click(await screen.findByRole("button", { name: "Challenge Ben" }));
    const pick = screen.getByRole("combobox", { name: /Game to challenge Ben in/ });
    expect(within(pick).getAllByRole("option").map((o) => o.textContent)).toEqual(["Number Hunt"]);
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(calls).toContain('POST /api/challenges {"userId":2,"game":"dummy-verified"}');
  });

  it("shows the server's reason when a challenge is refused", async () => {
    mockApi(me, { "POST /api/challenges": () => ({ status: 409, body: { detail: "there is already an open challenge between you two in this game" } }) });
    renderAt("/friends");
    await userEvent.click(await screen.findByRole("button", { name: "Challenge Ben" }));
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText(/already an open challenge/)).toBeInTheDocument();
  });

  it("lets you accept, decline and cancel, and reports finished duels", async () => {
    let data: object = {
      incoming: [row({ id: 5 })],
      active: [row({ id: 6, status: "accepted", direction: "outgoing", opponent: { userId: 3, name: "Cy" } })],
      finished: [row({ id: 4, status: "done", outcome: "lost", yourPoints: 40, theirPoints: 70 }), row({ id: 3, status: "expired", yourPoints: 50, theirPoints: null })],
    };
    const calls = mockApi(me, { "GET /api/challenges": () => data, "POST /api/challenges/5/accept": () => { data = EMPTY; return row({}); }, "DELETE /api/challenges/6": () => ({ ok: true }) });
    renderAt("/friends");
    const section = await screen.findByRole("region", { name: "Challenges" });
    expect(within(section).getByText("You lost, 40 to 70.")).toBeInTheDocument();
    expect(within(section).getByText(/Ran out\. You 50, Ben didn't play\./)).toBeInTheDocument();
    // a plain click (what a screen reader sends) confirms at once; a mouse has to hold
    fireEvent.click(within(section).getByRole("button", { name: "Cancel challenge with Cy" }));
    expect(calls).toContain("DELETE /api/challenges/6");
    await userEvent.click(within(section).getByRole("button", { name: "Accept challenge from Ben" }));
    expect(calls).toContain("POST /api/challenges/5/accept");
    await waitFor(() => expect(screen.queryByRole("region", { name: "Challenges" })).not.toBeInTheDocument());
  });
});

describe("activity feed and sharing", () => {
  it("shows what friends did, as text", async () => {
    mockApi(me, { "GET /api/feed": () => ({ days: 14, items: [
      { kind: "score", userId: 2, name: "Ben", picture: null, game: "dummy-verified", gameName: "Number Hunt", points: 88, at: new Date().toISOString() },
      { kind: "achievement", userId: 2, name: "<i>Ben</i>", picture: null, achievement: "Sharp", gameName: "Westerndle", at: new Date().toISOString() },
    ] }) });
    renderAt("/friends");
    const feed = await screen.findByRole("region", { name: "Friend activity" });
    expect(within(feed).getByText("88")).toBeInTheDocument();
    expect(within(feed).getByText("<i>Ben</i>")).toBeInTheDocument();
    expect(within(feed).getByText(/unlocked "Sharp" in Westerndle/)).toBeInTheDocument();
  });

  it("says so when friends have been quiet", async () => {
    mockApi(me);
    renderAt("/friends");
    expect(await screen.findByText(/Nothing from your friends in the last 14 days/)).toBeInTheDocument();
  });

  it("the sharing switch saves your choice", async () => {
    let on = true;
    const calls = mockApi(me, { "GET /api/me/settings": () => ({ shareActivity: on }), "PUT /api/me/settings": (_u, init) => { on = JSON.parse(init!.body!).shareActivity; return { shareActivity: on }; } });
    renderAt("/friends");
    const box = await screen.findByRole("checkbox", { name: /Show my activity to friends/ });
    expect(box).toBeChecked();
    await userEvent.click(box);
    expect(calls).toContain('PUT /api/me/settings {"shareActivity":false}');
    expect(screen.getByRole("checkbox", { name: /Show my activity/ })).not.toBeChecked();
  });

  it("puts the switch back and says why when saving fails", async () => {
    mockApi(me, { "PUT /api/me/settings": () => ({ status: 500, body: { detail: "could not save" } }) });
    renderAt("/friends");
    await userEvent.click(await screen.findByRole("checkbox", { name: /Show my activity/ }));
    expect(await screen.findByText("could not save")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Show my activity/ })).toBeChecked();
  });
});
