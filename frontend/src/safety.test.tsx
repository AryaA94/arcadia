import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";

type Handler = (init?: { method?: string; body?: string }) => { status?: number; body: unknown } | unknown;
const me = { id: 1, name: "Alice", email: "a@x", picture: null, friendCode: "ABC234", isGuest: false, isAdmin: false };
const admin = { ...me, id: 9, name: "Boss", isAdmin: true };

/** Answers API calls from a table of "METHOD /path" handlers and records every call made. */
function mockApi(user: object | null, routes: Record<string, Handler> = {}, extra: object = {}) {
  const calls: string[] = [];
  const table: Record<string, Handler> = {
    "GET /api/me": () => ({ user, ...extra }),
    "GET /api/auth/config": () => ({ googleClientId: null, devLogin: true }),
    "GET /api/games": () => ({ date: "2026-12-12", games: [] }),
    "GET /api/me/scores?limit=60": () => [],
    "GET /api/me/stats": () => ({ games: [], verifiedPlays: 0 }),
    "GET /api/blocks": () => [],
    "GET /api/friends": () => ({ code: "ABC234", friends: [{ userId: 2, name: "Ben", friendshipId: 7, todayPoints: 40, todayPlays: 1 }], incoming: [], outgoing: [] }),
    "GET /api/challenges": () => ({ incoming: [], active: [], finished: [] }),
    "GET /api/feed": () => ({ items: [], days: 14 }),
    "GET /api/me/settings": () => ({ shareActivity: true }),
    "GET /api/notifications/unread-count": () => ({ unread: 0 }),
    ...routes,
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    calls.push(init?.body ? `${key} ${init.body}` : key);
    const h = table[key];
    const out = h ? h(init) : { status: 404, body: { detail: `unmocked ${key}` } };
    const r = out && typeof out === "object" && "body" in (out as object) ? (out as { status?: number; body: unknown }) : { status: 200, body: out };
    return { ok: (r.status ?? 200) < 400, status: r.status ?? 200, statusText: "x", json: async () => r.body } as Response;
  }));
  return calls;
}
const renderAt = (path: string) => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
afterEach(() => vi.unstubAllGlobals());

describe("blocking and reporting", () => {
  it("blocks a friend and shows them under Blocked", async () => {
    let blocked: object[] = [];
    const calls = mockApi(me, {
      "GET /api/blocks": () => blocked,
      "POST /api/blocks": () => { blocked = [{ userId: 2, name: "Ben" }]; return { ok: true }; },
    });
    renderAt("/friends");
    fireEvent.click(await screen.findByRole("button", { name: "Block Ben" }));
    expect(await screen.findByRole("button", { name: "Unblock Ben" })).toBeInTheDocument();
    expect(calls).toContain('POST /api/blocks {"userId":2}');
  });

  it("sends a report with the chosen reason and note", async () => {
    const calls = mockApi(me, { "POST /api/reports": () => ({ ok: true, duplicate: false }) });
    renderAt("/friends");
    await userEvent.click(await screen.findByRole("button", { name: "Report Ben" }));
    await userEvent.selectOptions(screen.getByRole("combobox"), "spam");
    await userEvent.type(screen.getByLabelText("Details (optional)"), "ads in chat");
    await userEvent.click(screen.getByRole("button", { name: "Send report" }));
    expect(await screen.findByText(/An admin will look at it/)).toBeInTheDocument();
    expect(calls).toContain('POST /api/reports {"targetType":"user","targetId":2,"reason":"spam","note":"ads in chat"}');
  });

  it("shows a report error instead of pretending it worked", async () => {
    mockApi(me, { "POST /api/reports": () => ({ status: 404, body: { detail: "no such player" } }) });
    renderAt("/friends");
    await userEvent.click(await screen.findByRole("button", { name: "Report Ben" }));
    await userEvent.click(screen.getByRole("button", { name: "Send report" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("no such player");
  });
});

describe("account controls", () => {
  it("deleting needs the exact word, then signs the player out", async () => {
    const calls = mockApi(me, { "POST /api/me/delete": () => ({ ok: true }) });
    renderAt("/profile");
    await userEvent.click(await screen.findByRole("button", { name: /Delete account/ }));
    const confirm = screen.getByRole("button", { name: "Delete forever" });
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Type DELETE to confirm"), "delete");
    expect(confirm).toBeDisabled();
    await userEvent.clear(screen.getByLabelText("Type DELETE to confirm"));
    await userEvent.type(screen.getByLabelText("Type DELETE to confirm"), "DELETE");
    await userEvent.click(confirm);
    await waitFor(() => expect(calls).toContain('POST /api/me/delete {"confirm":"DELETE"}'));
    expect(await screen.findByText(/Sign in to keep your scores/)).toBeInTheDocument();
  });

  it("signs out everywhere", async () => {
    const calls = mockApi(me, { "POST /api/auth/logout-all": () => ({ ok: true }) });
    renderAt("/profile");
    await userEvent.click(await screen.findByRole("button", { name: /Sign out everywhere/ }));
    await waitFor(() => expect(calls).toContain("POST /api/auth/logout-all"));
  });

  it("a suspended account sees a notice, not the app", async () => {
    mockApi(null, {}, { suspended: true });
    renderAt("/");
    expect(await screen.findByRole("heading", { name: "Account suspended" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Download my data/ })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();
  });
});

describe("admin area", () => {
  const report = { id: 5, targetType: "user", targetId: 2, target: { name: "Ben", suspended: false }, reason: "abuse", note: "rude", status: "open", reporter: "Alice", created: "2026-12-12T10:00:00Z", handlerNote: null };
  const adminRoutes = {
    "GET /api/admin/overview": () => ({ users: 3, guests: 1, suspended: 0, scoresLast7Days: 9, invalidatedScores: 0, openReports: 1 }),
    "GET /api/admin/reports?status=open&page=1": () => ({ items: [report], total: 1, page: 1, pages: 1 }),
  };

  it("is only a page of text for players who aren't admins (the server refuses them anyway)", async () => {
    const calls = mockApi(me, adminRoutes);
    renderAt("/admin");
    expect(await screen.findByText(/for administrators/)).toBeInTheDocument();
    expect(calls.some((c) => c.includes("/api/admin"))).toBe(false);
  });

  it("lists open reports and resolves one", async () => {
    let open = [report];
    const calls = mockApi(admin, {
      ...adminRoutes,
      "GET /api/admin/reports?status=open&page=1": () => ({ items: open, total: open.length, page: 1, pages: 1 }),
      "POST /api/admin/reports/5/resolve": () => { open = []; return { ok: true }; },
    });
    renderAt("/admin");
    expect(await screen.findByText("Player: Ben")).toBeInTheDocument();
    expect(screen.getByText("“rude”")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(await screen.findByText("Nothing waiting.")).toBeInTheDocument();
    expect(calls).toContain('POST /api/admin/reports/5/resolve {"status":"dismissed"}');
  });

  it("suspending needs a reason, and an old sign-in asks to sign in again", async () => {
    const calls = mockApi(admin, {
      ...adminRoutes,
      "POST /api/admin/users/2/ban": () => ({ status: 403, body: { detail: "reauth_required" } }),
    });
    renderAt("/admin");
    await userEvent.click(await screen.findByRole("button", { name: "Suspend player" }));
    const confirm = screen.getByRole("button", { name: "Confirm" });
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/Reason to suspend player/i), "harassing a friend");
    await userEvent.click(confirm);
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText(/sign in again/i)).toBeInTheDocument();
    expect(calls).toContain('POST /api/admin/users/2/ban {"reason":"harassing a friend"}');
  });

  it("shows the audit log", async () => {
    mockApi(admin, {
      ...adminRoutes,
      "GET /api/admin/audit?page=1": () => ({ items: [{ id: 1, at: "2026-12-12T10:00:00Z", actor: "Boss", action: "user.ban", targetType: "user", targetId: 2, details: { reason: "spam" } }], total: 1, page: 1, pages: 1 }),
    });
    renderAt("/admin");
    await userEvent.click(await screen.findByRole("tab", { name: "Audit" }));
    expect(await screen.findByText("user.ban")).toBeInTheDocument();
    expect(screen.getByText(/"reason":"spam"/)).toBeInTheDocument();
  });
});
