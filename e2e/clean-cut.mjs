// Clean Cut inside the hub's real sandboxed iframe: its modules, font and WebGL load under the CSP, a finished run is
// saved as unverified, and the best score is still there after a reload. Uses the game's own #qa hook to step time, so
// it doesn't depend on how fast the machine can draw.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import fs from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright");
const base = process.argv[2] ?? "http://localhost:8000";
const shots = process.argv[3] ?? "./e2e-shots";
fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch();
const errors = [];

for (const [width, height] of [[1280, 800], [390, 844]]) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  await ctx.addInitScript(() => {
    if (self === top) return;
    location.hash = "#qa";
    const raf = requestAnimationFrame; // draw one frame, then only when the test asks
    self.requestAnimationFrame = (f) => raf((t) => { if (self.cleanCut) self.cleanCut.manual = true; f(t); });
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/status of 4\d\d/.test(m.text()) && errors.push(m.text()));
  const open = async () => {
    await page.goto(`${base}/play/clean-cut`);
    const frame = await (await page.locator("iframe").elementHandle()).contentFrame();
    await frame.waitForFunction(() => self.cleanCut?.state === "title", null, { timeout: 60000 });
    return frame;
  };
  const shot = async (frame, name) => {
    await frame.evaluate(() => { for (let i = 0; i < 120; i++) cleanCut.advance(1 / 60); cleanCut.render(); });
    await page.waitForTimeout(700); // the panels fade in
    await page.locator("iframe").screenshot({ path: `${shots}/clean-cut-${width}-${name}.png` });
  };

  let frame = await open();
  assert.ok(await frame.evaluate(() => document.fonts.load("16px Archivo").then((f) => f.length > 0)), "the game's own font loads");
  await shot(frame, "title");
  const fits = async (selectors) => {
    for (const s of selectors) {
      const inside = await frame.locator(s).evaluate((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; });
      assert.ok(inside, `${s} fits in the hub's frame at ${width}px`);
    }
  };
  await fits(["h1", "#play", "#cards"]);
  const box = await page.locator("iframe").boundingBox();
  const bar = await page.getByRole("navigation", { name: "Main" }).filter({ visible: true }).boundingBox();
  assert.ok(box.y >= 0 && box.y + box.height <= (width < 768 ? bar.y : height), "the whole game is on screen, clear of the tab bar");
  await frame.locator("#soundBtn").click();
  await fits(["#pauseTitle", "#music", "#upload", "#resume"]);
  await frame.locator("#resume").click();
  await frame.locator("#play").click();
  await page.keyboard.down("Shift"); // keys reach the game after one click
  assert.ok(await frame.evaluate(() => cleanCut.input.dashHold), "the keyboard reaches the game");
  await page.keyboard.up("Shift");
  await page.waitForTimeout(5200); // the hub refuses a run that ends sooner than minSeconds
  const saved = page.waitForResponse((r) => /\/api\/arcade\/clean-cut\/runs\/.+\/score$/.test(r.url()), { timeout: 60000 });
  const score = await frame.evaluate(() => {
    const c = cleanCut;
    c.sim.score = 41234; // a middling run: 20 points out of 100 on the manifest's curve
    for (let i = 0; i < 60 * 120 && c.state === "playing"; i++) c.advance(1 / 60);
    for (let i = 0; i < 120; i++) c.advance(1 / 60);
    return c.state === "over" ? c.sim.score : null;
  });
  assert.ok(score >= 41234, "standing still ends the run");
  const res = await saved;
  assert.equal(res.status(), 200, await res.text());
  await page.getByText(/Saved: \d+\/100/).waitFor();
  await shot(frame, "over");
  await fits(["#retry", "#switch", "#overTitle"]);

  const scores = (await (await page.request.get(`${base}/api/me/scores`)).json()).filter((r) => r.game === "clean-cut");
  assert.deepEqual(scores.map((r) => [r.raw, r.verified]), [[score, false]], "one unverified score, exactly as reported");
  assert.ok(scores[0].points >= 20 && scores[0].points < 100, `${score} became ${scores[0].points} points`);

  frame = await open();
  assert.equal(await frame.locator("#titleBest").textContent(), score.toLocaleString("en"), "the best score survives a reload");
  await page.getByRole("link", { name: "Arcade", exact: true }).first().click();
  await page.getByRole("heading", { level: 1 }).waitFor(); // leaving the game must not break the hub
  await ctx.close();
}
assert.deepEqual(errors, [], errors.join("\n"));
await browser.close();
console.log("clean-cut e2e passed");
