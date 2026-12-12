// Checks what Noise Floor needs from the hub, in a real browser, using a stand-in page that has the real build's hook
// points (so it runs without the multi-megabyte game). It exercises: WebAssembly under the sandbox CSP, the Google
// Fonts opt-in, localStorage that survives a reload, a solo daily dive saving an unverified score, and pass-and-play
// and course dives saving nothing.
//
//   cp -r games /tmp/arcadia-games
//   (cd backend && ../.venv/bin/python -m tools.import_noise_floor ../e2e/fixtures/noise-floor-standin.html --out /tmp/arcadia-games/noise-floor/index.html)
//   sed -i 's/"minSeconds": 20/"minSeconds": 0/' /tmp/arcadia-games/noise-floor/manifest.json   # the stand-in finishes instantly
//   ARCADIA_GAMES_DIR=/tmp/arcadia-games <start the API on :8000>
//   node e2e/noise-floor.mjs http://localhost:8000
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)("playwright");
const base = process.argv[2] ?? "http://localhost:8000";
const name = "nf" + Date.now().toString(36);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1100, height: 800 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const csp = [];
page.on("console", (m) => m.type() === "error" && !/fonts\.(googleapis|gstatic)/.test(m.text()) && errors.push(m.text()));
page.on("console", (m) => /Content Security Policy/i.test(m.text()) && !/fonts\./.test(m.text()) && csp.push(m.text()));

await page.goto(base);
await page.getByRole("link", { name: "Profile" }).last().click();
await page.getByPlaceholder("Name").fill(name);
await page.getByRole("button", { name: "Sign in for testing" }).click();
await page.getByRole("heading", { name }).waitFor();

async function openGame() {
  await page.goto(base + "/play/noise-floor");
  const frame = page.frameLocator("iframe");
  await frame.locator("#state").filter({ hasText: /ready|failed/ }).waitFor();
  return frame;
}

let frame = await openGame();
let state = await frame.locator("#state").textContent();
assert.match(state, /^ready, run 1/, "WebAssembly should compile and the game should start: " + state);
assert.equal(await frame.locator("#board-open").isVisible(), false, "the game's own leaderboard button is hidden");

// pass-and-play and course dives report nothing
await frame.locator("#finish-pass").click();
await frame.locator("#finish-course").click();
await page.waitForTimeout(400);
assert.equal(await frame.locator("#post-status").textContent(), "");

// a solo daily dive reports its total (350 of 700) and the hub stores it unverified
await frame.locator("#finish-solo").click();
await frame.locator("#post-status").filter({ hasText: "Saved to Arcadia" }).waitFor();
assert.match(await frame.locator("#post-status").textContent(), /Saved to Arcadia: 50\/100/);

// what the game saved is still there after a reload, kept by the hub
frame = await openGame();
state = await frame.locator("#state").textContent();
assert.match(state, /^ready, run 2, daily=\{"status":"done"\}/, "saved data should survive a reload: " + state);

// a different player starts with nothing
const other = await browser.newContext({ viewport: { width: 1100, height: 800 } });
const p2 = await other.newPage();
await p2.goto(base);
await p2.getByRole("link", { name: "Profile" }).last().click();
await p2.getByPlaceholder("Name").fill(name + "b");
await p2.getByRole("button", { name: "Sign in for testing" }).click();
await p2.getByRole("heading", { name: name + "b" }).waitFor();
await p2.goto(base + "/play/noise-floor");
await p2.frameLocator("iframe").locator("#state").filter({ hasText: /ready/ }).waitFor();
assert.match(await p2.frameLocator("iframe").locator("#state").textContent(), /^ready, run 1, daily=none/);

// the score is on the profile as unverified and is not in the league
const scores = await (await page.request.get(base + "/api/me/scores")).json();
const mine = scores.filter((r) => r.game === "noise-floor");
assert.equal(mine.length, 1, "exactly one score: pass-and-play and course dives saved nothing");
assert.deepEqual([mine[0].raw, mine[0].points, mine[0].verified], [350, 50, false]);
const lr = await page.request.get(base + "/api/leagues");
assert.equal(lr.status(), 200);
const league = JSON.stringify(await lr.json());
assert.ok(!league.includes("noise-floor"), "unverified scores never reach a league");

assert.deepEqual(csp, [], "no CSP violations: " + csp.join("\n"));
assert.deepEqual(errors, [], "console errors: " + errors.join("\n"));
await browser.close();
console.log("noise-floor e2e passed");
