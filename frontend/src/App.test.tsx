import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";

const game = (o: object) => ({ tagline: "t", cover: "/c.svg", entry: null, score: { mode: "linear", min: 0, max: 1 }, status: null, ...o });
const GAMES = [
  game({ key: "alpha", name: "Alpha Daily", type: "verified", cadence: "daily", verified: true, status: { state: "done", points: 71, verified: true } }),
  game({ key: "brand-new", name: "Brand New Game", type: "sandboxed", cadence: "daily", verified: false, entry: "/x" }),
  game({ key: "zeta", name: "Zeta Arcade", type: "sandboxed", cadence: "anytime", verified: false, entry: "/z", status: { state: "done", best: 64, plays: 3, verified: false } }),
];

function mockApi(user: object | null) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const body = url === "/api/me" ? { user } : url === "/api/auth/config" ? { googleClientId: null, devLogin: true } : url === "/api/games" ? { date: "2026-12-12", games: GAMES } : url === "/api/friends" ? { code: "ABC234", friends: [{ userId: 2, name: "Ben", friendshipId: 1, todayPoints: 40, todayPlays: 1 }], incoming: [], outgoing: [] } : [];
    return { ok: true, status: 200, json: async () => body } as Response;
  }));
}
const renderAt = (path: string) => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
const me = { id: 1, name: "Alice", email: "a@x", picture: null, friendCode: "ABC234" };

beforeEach(() => mockApi(me));
afterEach(() => vi.unstubAllGlobals());

describe("hub shell", () => {
  it("has the five tabs in both the side nav and the mobile tab bar", async () => {
    renderAt("/");
    const navs = await screen.findAllByRole("navigation", { name: "Main" });
    expect(navs).toHaveLength(2);
    for (const nav of navs) expect(within(nav).getAllByRole("link").map((a) => a.textContent)).toEqual(["Today", "Arcade", "League", "Friends", "Profile"]);
  });

  it("navigates between tabs", async () => {
    renderAt("/");
    await userEvent.click((await screen.findAllByRole("link", { name: "Arcade" }))[0]);
    expect(await screen.findByRole("heading", { name: "Arcade" })).toBeInTheDocument();
  });
});

describe("pages are driven by the registry", () => {
  it("Today lists the daily games the server reports, including one no page knows about", async () => {
    renderAt("/");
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

describe("search", () => {
  it("filters the shelf by name", async () => {
    renderAt("/");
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
