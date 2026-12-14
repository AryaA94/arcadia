import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";

const game = (o: object) => ({ tagline: "t", cover: "/c.svg", entry: null, score: { mode: "linear", min: 0, max: 1 }, status: null, ...o });
const GAMES = [
  game({ key: "alpha", name: "Alpha Daily", type: "verified", cadence: "daily", verified: true, status: { state: "done", points: 71, verified: true } }),
  game({ key: "brand-new", name: "Brand New Game", type: "sandboxed", cadence: "daily", verified: false, entry: "/x" }),
  game({ key: "partner", name: "Partner Game", type: "external", cadence: "daily", verified: true, status: { state: "done", points: 86, verified: true } }),
  game({ key: "zeta", name: "Zeta Arcade", type: "sandboxed", cadence: "anytime", verified: false, entry: "/z", status: { state: "done", best: 64, plays: 3, verified: false } }),
];

function mockApi(user: object | null) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const body = url === "/api/me" ? { user } : url === "/api/auth/config" ? { googleClientId: null, devLogin: true } : url === "/api/games" ? { date: "2026-12-12", games: GAMES } : url.startsWith("/api/me/stats") ? { games: [], verifiedPlays: 0 } : url === "/api/challenges" ? { incoming: [], active: [], finished: [] } : url === "/api/feed" ? { items: [], days: 14 } : url === "/api/me/settings" ? { shareActivity: true } : url === "/api/notifications/unread-count" ? { unread: 0 } : url === "/api/friends" ? { code: "ABC234", friends: [{ userId: 2, name: "Ben", friendshipId: 1, todayPoints: 40, todayPlays: 1 }], incoming: [], outgoing: [] } : [];
    return { ok: true, status: 200, json: async () => body } as Response;
  }));
}
const renderAt = (path: string) => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
const me = { id: 1, name: "Alice", email: "a@x", picture: null, friendCode: "ABC234", isGuest: false };
const guest = { id: 9, name: "Guest 1234", email: null, picture: null, friendCode: "GGG222", isGuest: true };

beforeEach(() => mockApi(me));
afterEach(() => vi.unstubAllGlobals());

describe("hub shell", () => {
  it("has four tabs, not six, in both the side nav and the mobile tab bar", async () => {
    renderAt("/");
    const navs = await screen.findAllByRole("navigation", { name: "Main" });
    expect(navs).toHaveLength(2);
    for (const nav of navs) expect(within(nav).getAllByRole("link").map((a) => a.textContent)).toEqual(["Store", "Today", "Compete", "Profile"]);
  });

  it("finds the arcade inside the store, and leagues and friends inside Compete", async () => {
    renderAt("/");
    const store = await screen.findByRole("navigation", { name: "Store" });
    await userEvent.click(within(store).getByRole("link", { name: "Arcade" }));
    expect(await screen.findByRole("heading", { name: "Arcade" })).toBeInTheDocument();
    const [side] = screen.getAllByRole("navigation", { name: "Main" });
    expect(within(side).getByRole("link", { name: "Store" })).toHaveAttribute("aria-current", "page");
    await userEvent.click(within(side).getByRole("link", { name: "Compete" }));
    const compete = await screen.findByRole("navigation", { name: "Compete" });
    await userEvent.click(within(compete).getByRole("link", { name: "Friends" }));
    expect(await screen.findByRole("heading", { name: "Friends" })).toBeInTheDocument();
    expect(within(side).getByRole("link", { name: "Compete" })).toHaveAttribute("aria-current", "page");
    expect(within(side).getByRole("link", { name: "Store" })).not.toHaveAttribute("aria-current");
  });
});

describe("partner games", () => {
  function launchMock(reply: () => Response) {
    mockApi(me);
    const base = fetch as unknown as (url: string, init?: { method?: string }) => Promise<Response>;
    const fetchMock = vi.fn(async (url: string, init?: { method?: string }) => (url === "/api/games/partner/launch" ? reply() : base(url, init)));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }
  const fakeTab = () => ({ opener: "hub", location: { href: "" }, close: vi.fn(), document: { title: "", body: { style: { cssText: "" }, textContent: "" } } });
  const ok = () => ({ ok: true, status: 200, json: async () => ({ url: "https://partner.example/?arcadia=tok" }) }) as Response;

  it("open in a new tab, signed in through the hub, and show today's result", async () => {
    const tab = fakeTab();
    const open = vi.fn(() => tab);
    vi.stubGlobal("open", open);
    const fetchMock = launchMock(ok);
    renderAt("/play/partner");
    expect(await screen.findByTestId("external-status")).toHaveTextContent("86 points");
    expect(screen.queryByRole("application")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Open Partner Game/ }));
    expect(open).toHaveBeenCalledWith("", "_blank");
    await waitFor(() => expect(tab.location.href).toBe("https://partner.example/?arcadia=tok"));
    expect(tab.opener).toBeNull(); // the game's site gets no handle back to the hub
    expect(tab.close).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls.some(([u, i]) => u === "/api/games/partner/launch" && i?.method === "POST")).toBe(true);
  });

  it("offers a plain link when the browser blocks the new tab", async () => {
    vi.stubGlobal("open", vi.fn(() => null));
    launchMock(ok);
    renderAt("/play/partner");
    await userEvent.click(await screen.findByRole("button", { name: /Open Partner Game/ }));
    const link = await screen.findByRole("link", { name: "Open Partner Game" });
    expect(link).toHaveAttribute("href", "https://partner.example/?arcadia=tok");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", expect.stringContaining("noopener"));
  });

  it("closes the empty tab and says why when the launch fails", async () => {
    const tab = fakeTab();
    vi.stubGlobal("open", vi.fn(() => tab));
    launchMock(() => ({ ok: false, status: 404, statusText: "x", json: async () => ({ detail: "no such game" }) }) as Response);
    renderAt("/play/partner");
    await userEvent.click(await screen.findByRole("button", { name: /Open Partner Game/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("no such game");
    expect(tab.close).toHaveBeenCalled();
  });
});

describe("pages are driven by the registry", () => {
  it("Today lists the daily games the server reports, including one no page knows about", async () => {
    renderAt("/today");
    expect(await screen.findByRole("link", { name: /Alpha Daily/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Brand New Game/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Zeta Arcade/ })).not.toBeInTheDocument();
    expect(screen.getByText("Today 71/100")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Brand New Game" })).toBeInTheDocument(); // featured: the first game not yet finished
  });

  it("Arcade lists anytime games only, with their unverified badge and best score", async () => {
    renderAt("/arcade");
    expect(await screen.findByRole("link", { name: /Zeta Arcade/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Alpha Daily/ })).not.toBeInTheDocument();
    expect(screen.getAllByText("Unverified").length).toBeGreaterThan(0);
    expect(screen.getByText(/Best 64\/100 · 3 plays/)).toBeInTheDocument();
  });

  it("sandboxed games are framed with scripts only", async () => {
    renderAt("/play/zeta");
    const frame = await screen.findByTitle("Zeta Arcade");
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
  });
});

describe("signed out", () => {
  it("asks for sign-in on League and Friends, and offers the dev login", async () => {
    mockApi(null);
    renderAt("/league");
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in for testing" })).toBeInTheDocument();
  });
});

describe("playing without an account", () => {
  it("opening a game as a visitor starts a guest quietly, with no sign-in step", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string }) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      const body = url === "/api/me" ? { user: null } : url === "/api/auth/config" ? { googleClientId: null, devLogin: false } : url === "/api/games" ? { date: "2026-12-12", games: GAMES } : url === "/api/auth/guest" ? { user: guest } : [];
      return { ok: true, status: 200, json: async () => body } as Response;
    }));
    renderAt("/play/zeta");
    expect(await screen.findByTitle("Zeta Arcade")).toBeInTheDocument(); // the game appears once the guest exists
    expect(calls).toContain("POST /api/auth/guest");
    expect(screen.queryByRole("heading", { name: "Sign in" })).not.toBeInTheDocument();
  });

  it("a visitor sees games as playable, not locked behind sign-in", async () => {
    mockApi(null);
    renderAt("/today");
    expect(await screen.findByRole("link", { name: /Brand New Game/ })).toBeInTheDocument();
    expect(screen.getAllByText("Play now").length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { name: "Play now, sign in later" })).toBeInTheDocument();
  });

  it("a guest is told their scores come with them, and is kept out of leagues and friends", async () => {
    mockApi(guest);
    renderAt("/league");
    expect(await screen.findByRole("heading", { name: "Create a free account" })).toBeInTheDocument();
    expect(screen.getByText(/come with you/)).toBeInTheDocument();
  });

  it("a guest's profile has no email and no sign-out, only the offer to sign in", async () => {
    mockApi(guest);
    renderAt("/profile");
    expect(await screen.findByRole("heading", { name: "You're playing as a guest" })).toBeInTheDocument();
    expect(screen.getByText("Guest, saved on this device")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign out" })).not.toBeInTheDocument();
  });
});

describe("search", () => {
  it("filters the shelf by name", async () => {
    renderAt("/today");
    await screen.findByRole("link", { name: /Alpha Daily/ });
    await userEvent.type(screen.getAllByRole("searchbox", { name: "Search games" })[0], "brand");
    expect(screen.queryByRole("link", { name: /Alpha Daily/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Brand New Game/ })).toBeInTheDocument();
  });
});

describe("social panel", () => {
  it("lists friends with their points today", async () => {
    renderAt("/");
    const panel = await screen.findByRole("complementary", { name: "Social" });
    expect(await within(panel).findByText("Ben")).toBeInTheDocument();
    expect(within(panel).getByText("40")).toBeInTheDocument();
  });
});
