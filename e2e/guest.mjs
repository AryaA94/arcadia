// A stranger opens a game with no account, plays, then signs in; their score comes with them.
// Needs the app running in dev mode with the built frontend. Usage: node e2e/guest.mjs [baseUrl]
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)("playwright");
const base = process.argv[2] ?? "http://localhost:8000";
const name = "Visitor" + Date.now().toString(36);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && !/401/.test(m.text()) && errors.push(m.text()));

// 1. Straight into a game: no sign-in step. (A 401 from the first /api/me is the app discovering nobody is signed in.)
await page.goto(`${base}/play/dummy-arcade`);
const frame = page.frameLocator("iframe");
await frame.getByText("Your score will be saved as unverified.").waitFor();
const me = await (await page.request.get(`${base}/api/me`)).json();
assert.equal(me.user.isGuest, true);

// 2. Play it
await frame.getByRole("button", { name: "Start" }).click();
const t0 = Date.now();
while (Date.now() - t0 < 10400) {
  await frame.locator("#target").dispatchEvent("pointerdown", undefined, { timeout: 500 }).catch(() => {}); // not a coordinate click: on a phone-sized screen it can land on the fixed tab bar
  await page.waitForTimeout(250);
}
await page.getByText(/Saved: \d+\/100/).waitFor({ timeout: 8000 });

// 3. Leagues and friends are for accounts
await page.getByRole("link", { name: "Compete" }).last().click();
await page.getByRole("heading", { name: "Create a free account" }).waitFor();

// 4. Sign in: the same person, now with an account, and the score is still there
await page.getByRole("link", { name: "Profile" }).last().click();
await page.getByRole("heading", { name: "You're playing as a guest" }).waitFor();
await page.getByPlaceholder("Name").fill(name);
await page.getByRole("button", { name: "Sign in for testing" }).click();
await page.getByRole("heading", { name }).waitFor();
const scores = await (await page.request.get(`${base}/api/me/scores`)).json();
assert.equal(scores.filter((s) => s.game === "dummy-arcade").length, 1, "the guest's score came with them");
assert.equal(scores[0].verified, false);
assert.equal((await (await page.request.get(`${base}/api/me`)).json()).user.isGuest, false);
await page.getByRole("link", { name: "Compete" }).last().click();
await page.getByLabel("New league").waitFor(); // now a full member

assert.deepEqual(errors, [], errors.join("\n"));
await browser.close();
console.log("guest e2e passed");
