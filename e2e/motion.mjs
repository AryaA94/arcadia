// Each game's own animation: it plays when its card is hovered, again on the play page, and not at all for people who
// ask their device for less motion. Screenshots go to argv[3] (default ./e2e-shots) so a human can look at them.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import fs from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright");

const base = process.argv[2] ?? "http://localhost:8000";
const shots = process.argv[3] ?? "./e2e-shots";
fs.mkdirSync(shots, { recursive: true });
const games = { westerndle: "tiles", "dummy-verified": "digits", "dummy-arcade": "radar", "noise-floor": "sonar" };
const errors = [];
const browser = await chromium.launch();

async function open(reducedMotion) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: reducedMotion ? "reduce" : "no-preference" });
  const page = await ctx.newPage();
  page.on("console", (m) => m.type() === "error" && !/status of 4\d\d/.test(m.text()) && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  return { ctx, page };
}

// 1. Hover: the card's layer fades in and its animations run
const { ctx, page } = await open(false);
await page.goto(`${base}/browse`);
for (const [key, motion] of Object.entries(games)) {
  const card = page.locator("a.group", { has: page.locator(`.gm-${motion}`) }).first();
  await card.waitFor();
  const layer = card.locator(`.gm-${motion}`);
  assert.equal(await layer.count(), 1, `${key} has a ${motion} layer`);
  assert.equal(await layer.evaluate((el) => getComputedStyle(el).opacity), "0", `${key} is quiet until hovered`);
  await card.hover();
  await page.waitForTimeout(700);
  assert.equal(await layer.evaluate((el) => getComputedStyle(el).opacity), "1", `${key} plays on hover`);
  const running = await layer.evaluate((el) => [...el.querySelectorAll("*")].some((n) => getComputedStyle(n).animationName !== "none" && getComputedStyle(n).animationPlayState === "running"));
  assert.ok(running, `${key}'s animation is running`);
  await card.locator("> div").first().screenshot({ path: `${shots}/motion-${key}-card.png` });
  await page.mouse.move(5, 5);
}

// 2. The play page plays it once, then fades it away
await page.goto(`${base}/play/dummy-arcade`);
const stage = page.locator('.gm[data-mode="launch"]');
await stage.waitFor({ state: "attached" });
await page.waitForTimeout(600);
await page.locator("main header").first().screenshot({ path: `${shots}/motion-play-signal-lock.png` });
await page.waitForTimeout(4200);
assert.equal(await stage.evaluate((el) => getComputedStyle(el).opacity), "0", "the launch animation fades out and leaves the page calm");
await ctx.close();

// 3. Reduced motion: nothing animates
const calm = await open(true);
await calm.page.goto(`${base}/browse`);
const calmCard = calm.page.locator("a.group", { has: calm.page.locator(".gm-tiles") }).first();
await calmCard.hover();
assert.equal(await calmCard.locator(".gm").evaluate((el) => getComputedStyle(el).display), "none", "reduced motion hides the animation");
await calm.ctx.close();

assert.deepEqual(errors, []);
await browser.close();
console.log("motion e2e: ok");
