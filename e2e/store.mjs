// Browser check of the store: carousel, search, a game's page, favorites and the library, and an admin hiding a game.
// Needs the app running in dev mode with ARCADIA_ADMIN_EMAILS=boss@dev.local (e2e/run.sh does both).
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import fs from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright");

const base = process.argv[2] ?? "http://localhost:8000";
const shots = process.argv[3] ?? "./e2e-shots";
fs.mkdirSync(shots, { recursive: true });
const stamp = Date.now().toString(36).slice(-5);
const errors = [];
const browser = await chromium.launch();

async function player(name, viewport = { width: 1200, height: 850 }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on("console", (m) => m.type() === "error" && !/status of 4\d\d/.test(m.text()) && errors.push(`${name}: ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(`${base}/profile`);
  await page.getByPlaceholder("Name").fill(name);
  await page.getByRole("button", { name: "Sign in for testing" }).click();
  await page.getByRole("heading", { name }).waitFor();
  return { ctx, page };
}

const ada = await player(`Ada${stamp}`);
const p = ada.page;

// The front page: a carousel of featured games and shelves
await p.goto(base);
const carousel = p.getByRole("region", { name: "Featured games" });
await carousel.waitFor();
await carousel.getByRole("button", { name: "Pause rotating" }).click();
await p.getByRole("region", { name: "Recently added" }).waitFor();
await p.screenshot({ path: `${shots}/10-store-desktop.png` });

// Search from the top bar reaches the whole catalogue
await p.getByRole("searchbox", { name: "Search games" }).first().fill("ocean");
await p.getByRole("heading", { name: "Browse" }).waitFor();
await p.getByRole("link", { name: "Noise Floor" }).waitFor();
assert.equal(await p.getByRole("link", { name: "Number Hunt" }).count(), 0, "search narrows the list");
assert.match(p.url(), /q=ocean/);
await p.getByRole("searchbox", { name: "Search games" }).first().fill("zzzzzz");
await p.getByText("No games match.").waitFor();
await p.getByRole("button", { name: "Clear filters" }).first().click();
await p.getByRole("link", { name: "Number Hunt" }).waitFor();

// Filters
await p.getByRole("button", { name: /^Arcade/ }).click();
await p.getByRole("link", { name: "Signal Lock" }).waitFor();
await p.getByRole("button", { name: "Clear filters" }).first().click();

// A game's page, favoriting, and the library
await p.getByRole("link", { name: "Number Hunt" }).click();
await p.getByRole("heading", { name: "Number Hunt" }).waitFor();
await p.getByText("How scoring works").waitFor();
await p.getByRole("region", { name: "Leaderboard" }).waitFor();
await p.getByRole("tab", { name: "All time" }).waitFor();
await p.getByRole("button", { name: /Add to favorites/ }).click();
await p.getByRole("button", { name: /In favorites/ }).waitFor();
await p.screenshot({ path: `${shots}/11-game-page-desktop.png`, fullPage: true });
await p.getByRole("link", { name: /Play Number Hunt/ }).click();
await p.getByLabel("Your guess").fill("50");
await p.getByRole("button", { name: "Guess" }).click();
await p.getByText("50", { exact: true }).first().waitFor();
await p.goto(`${base}/library`);
await p.getByRole("region", { name: "Favorites" }).getByRole("link", { name: "Number Hunt" }).waitFor();
await p.getByRole("region", { name: "Continue playing" }).getByRole("link", { name: "Number Hunt" }).waitFor();
await p.screenshot({ path: `${shots}/12-library-desktop.png` });
// A favorite is private to the player who made it
const other = await player(`Ben${stamp}`);
await other.page.goto(`${base}/game/dummy-verified`);
await other.page.getByRole("button", { name: /Add to favorites/ }).waitFor();

// Phone layout: the four tabs fit, and the carousel and cards don't overflow sideways
const phone = await player(`Cy${stamp}`, { width: 360, height: 740 });
await phone.page.goto(base);
await phone.page.getByRole("region", { name: "Featured games" }).waitFor();
const nav = phone.page.getByRole("navigation", { name: "Main" }).filter({ visible: true });
assert.equal(await nav.getByRole("link").count(), 4);
const overflow = await phone.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
assert.ok(overflow <= 0, `page scrolls sideways by ${overflow}px`);
await phone.page.screenshot({ path: `${shots}/13-store-mobile.png` });
await phone.page.goto(`${base}/game/westerndle`);
await phone.page.getByRole("heading", { name: "Westerndle" }).waitFor();
assert.ok((await phone.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 0, "game page fits a phone");

// An administrator hides a game; players stop seeing it; then it comes back
const boss = await player("Boss");
await boss.page.goto(`${base}/admin`);
await boss.page.getByRole("tab", { name: "Games" }).click();
const row = boss.page.getByRole("listitem").filter({ hasText: "Signal Lock" });
await row.getByRole("button", { name: "Hide from players" }).click();
await row.getByText("hidden").waitFor();
await p.goto(`${base}/browse`);
await p.getByRole("link", { name: "Number Hunt" }).waitFor();
assert.equal(await p.getByRole("link", { name: "Signal Lock" }).count(), 0, "hidden game is gone from the store");
await p.goto(`${base}/game/dummy-arcade`);
await p.getByRole("heading", { name: "Game not found" }).waitFor();
await row.getByRole("button", { name: "Show to players" }).click();
await p.goto(`${base}/game/dummy-arcade`);
await p.getByRole("heading", { name: "Signal Lock" }).waitFor();

await browser.close();
assert.deepEqual(errors, [], "no console errors");
console.log("store e2e ok");
