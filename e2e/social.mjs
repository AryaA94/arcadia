// Browser check of the social layer: friend notifications, a one-day challenge settled by real verified plays,
// the friends' activity feed, and the sharing switch. Needs the app running in dev mode (e2e/run.sh does that).
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)("playwright");

const base = process.argv[2] ?? "http://localhost:8000";
const stamp = Date.now().toString(36).slice(-5);
const names = { alice: `Ann${stamp}`, bob: `Bo${stamp}` };
const errors = [];
const browser = await chromium.launch();

async function player(name) {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 800 } });
  const page = await ctx.newPage();
  page.on("console", (m) => m.type() === "error" && !/status of 4\d\d/.test(m.text()) && errors.push(`${name}: ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(`${base}/profile`);
  await page.getByPlaceholder("Name").fill(name);
  await page.getByRole("button", { name: "Sign in for testing" }).click();
  await page.getByRole("heading", { name }).waitFor();
  return { ctx, page };
}

/** Win Number Hunt for real: bisect on the server's higher/lower hints. */
async function playNumberHunt(page) {
  let lo = 1, hi = 100;
  for (let i = 0; i < 12; i++) {
    const mid = Math.floor((lo + hi) / 2);
    const out = await (await page.request.post(`${base}/api/games/dummy-verified/act`, { data: { action: { value: mid } } })).json();
    if (out.done) return out;
    const hint = out.view.guesses.find((g) => g.value === mid).hint;
    [lo, hi] = hint === "higher" ? [mid + 1, hi] : [lo, mid - 1];
  }
  throw new Error("never finished Number Hunt");
}

const alice = await player(names.alice);
const bob = await player(names.bob);

// A friend request rings Bob's bell; accepting rings Alice's.
await bob.page.goto(`${base}/friends`);
const code = await bob.page.getByTestId("friend-code").innerText();
await alice.page.goto(`${base}/friends`);
await alice.page.getByPlaceholder("Their code").fill(code);
await alice.page.getByRole("button", { name: "Add", exact: true }).click();
await alice.page.getByText("Request sent.").waitFor();
await bob.page.goto(`${base}/today`);
await bob.page.getByRole("link", { name: "Notifications, 1 unread" }).waitFor();
await bob.page.getByRole("link", { name: /^Notifications/ }).click();
await bob.page.getByText(`${names.alice} sent you a friend request.`).waitFor();
await bob.page.goto(`${base}/friends`);
await bob.page.getByRole("button", { name: `Accept ${names.alice}` }).click();
await bob.page.getByText(names.alice).first().waitFor();
await alice.page.goto(`${base}/notifications`);
await alice.page.getByText(`${names.bob} accepted your friend request.`).waitFor();
await alice.page.getByRole("button", { name: "Mark all read" }).click();
await alice.page.getByRole("link", { name: "Notifications", exact: true }).waitFor();

// Alice challenges Bob; Bob accepts.
await alice.page.goto(`${base}/friends`);
await alice.page.getByRole("button", { name: `Challenge ${names.bob}` }).click();
await alice.page.getByRole("button", { name: "Send", exact: true }).click();
await alice.page.getByText("Waiting for them to accept.").waitFor();
await bob.page.goto(`${base}/friends`);
await bob.page.getByRole("button", { name: `Accept challenge from ${names.alice}` }).click();
await bob.page.getByText("Play today (or tomorrow) to settle it.").waitFor();

// Both play for real; the server settles it the moment the second result lands.
const a = await playNumberHunt(alice.page);
const b = await playNumberHunt(bob.page);
const outcome = a.points > b.points ? ["You won", "You lost"] : a.points < b.points ? ["You lost", "You won"] : ["Tied", "Tied"];
await alice.page.goto(`${base}/friends`);
await alice.page.getByText(new RegExp(`${outcome[0]}, ${a.points} to ${b.points}`)).waitFor();
await bob.page.goto(`${base}/friends`);
await bob.page.getByText(new RegExp(`${outcome[1]}, ${b.points} to ${a.points}`)).waitFor();
await bob.page.goto(`${base}/notifications`);
await bob.page.getByText(new RegExp(`your Number Hunt challenge with ${names.alice}`)).waitFor();

// The feed shows the friend's verified play; switching sharing off removes it for them.
await alice.page.goto(`${base}/friends`);
const feed = alice.page.getByRole("region", { name: "Friend activity" });
await feed.getByText(names.bob).first().waitFor();
await bob.page.goto(`${base}/friends`);
await Promise.all([
  bob.page.waitForResponse((r) => r.url().endsWith("/api/me/settings") && r.request().method() === "PUT"),
  bob.page.getByRole("checkbox", { name: /Show my activity to friends/ }).uncheck(),
]);
await alice.page.reload();
await alice.page.getByRole("region", { name: "Friend activity" }).getByText(/Nothing from your friends/).waitFor();
assert.equal((await alice.page.request.get(`${base}/api/feed`)).status(), 200);

// A phone-sized screen has no sideways scroll on the new page.
await bob.page.setViewportSize({ width: 360, height: 740 });
await bob.page.goto(`${base}/notifications`);
await bob.page.getByRole("heading", { name: "Notifications" }).waitFor();
assert.ok(await bob.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "notifications overflows at 360px");

assert.deepEqual(errors, []);
await browser.close();
console.log("social e2e: ok");
