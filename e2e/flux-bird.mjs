// Flux Bird inside the hub's real sandboxed iframe: the whole canvas fits the frame, taps and keys reach it, a finished
// run is saved as unverified without the result screen being wiped by the hub's next run, and the best score survives a
// reload. The game's top-level names are visible to evaluate(), so the test can fix the random modifier.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import fs from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright");
const base = process.argv[2] ?? "http://localhost:8000";
const shots = process.argv[3] ?? "./e2e-shots";
fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch();
const errors = [];

for (const [width, height, hasTouch] of [[1280, 800, false], [390, 844, true]]) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  const open = async () => {
    await page.goto(`${base}/play/flux-bird`);
    const frame = await (await page.locator("iframe").elementHandle()).contentFrame();
    await frame.waitForFunction(() => typeof fxState !== "undefined" && fxState === "MENU");
    return frame;
  };
  let frame = await open();
  const fit = await frame.locator("#main").evaluate((c) => {
    const r = c.getBoundingClientRect();
    return { inside: r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, ratio: r.width / r.height };
  });
  assert.ok(fit.inside, `the whole game fits the hub's frame at ${width}px`);
  assert.ok(Math.abs(fit.ratio - 2 / 3) < 0.01, "the picture isn't stretched");
  await page.locator("iframe").screenshot({ path: `${shots}/flux-bird-${width}-menu.png` });

  // The real way in: a tap (or click), the four-second preview, then a run.
  const canvas = frame.locator("#main");
  await (hasTouch ? canvas.tap() : canvas.click());
  assert.equal(await frame.evaluate(() => fxState), "PREVIEW");
  await frame.evaluate(() => { fxMod = MODS[0]; });
  await frame.waitForFunction(() => fxState === "PLAYING", null, { timeout: 15000 });
  // Hold the bird still and note each flap, so the check doesn't race gravity.
  await frame.evaluate(() => { self.flaps = 0; Object.defineProperty(fxBird, "vy", { get: () => 0, set: (v) => { if (v === FLAP) self.flaps++; } }); });
  await (hasTouch ? canvas.tap() : page.keyboard.press("Space"));
  assert.equal(await frame.evaluate(() => self.flaps), 1, `one ${hasTouch ? "tap" : "press of space"} is one flap`);

  // The hub refuses a run that ends sooner than minSeconds, so stay up for a moment, then fall.
  const saved = page.waitForResponse((r) => /\/api\/arcade\/flux-bird\/runs\/.+\/score$/.test(r.url()), { timeout: 60000 });
  await frame.evaluate(() => { fxScore = 12; fxPipes = []; fxPipeT = 1e9; fxBird.y = 300; });
  await page.waitForTimeout(2500);
  await frame.evaluate(() => { fxBird.y = H; });
  const res = await saved;
  assert.equal(res.status(), 200, await res.text());
  await page.getByText("Saved: 24/100").waitFor(); // 12 of 50 points
  await page.waitForTimeout(600); // the hub has opened its next run by now
  assert.equal(await frame.evaluate(() => fxState), "DEAD", "the result stays up until the player leaves it");
  await page.locator("iframe").screenshot({ path: `${shots}/flux-bird-${width}-over.png` });
  const at = await canvas.evaluate((c) => { const r = c.getBoundingClientRect(), b = fxBtnPlay; return { x: ((b.x + b.w / 2) * r.width) / 400, y: ((b.y + b.h / 2) * r.height) / 600 }; });
  await (hasTouch ? canvas.tap({ position: at }) : canvas.click({ position: at }));
  assert.equal(await frame.evaluate(() => fxState), "PREVIEW", "play again works where the button is drawn");

  const scores = (await (await page.request.get(`${base}/api/me/scores`)).json()).filter((r) => r.game === "flux-bird");
  assert.deepEqual(scores.map((r) => [r.raw, r.verified]), [[12, false]], "one unverified score, exactly as reported");
  frame = await open();
  await frame.waitForFunction(() => fluxBest === 12, null, { timeout: 5000 });
  await ctx.close();
}
assert.deepEqual(errors, [], errors.join("\n"));
await browser.close();
console.log("flux-bird e2e passed");
