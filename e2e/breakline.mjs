// Breakline inside the hub's real sandboxed iframe: its packed models, sounds and WebGL load under the CSP with no
// network request refused, a finished race is saved as unverified, and the best time is still there after a reload.
// Steps the race by hand, so it doesn't depend on how fast the machine can draw.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import fs from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright");
const base = process.argv[2] ?? "http://localhost:8000";
const shots = process.argv[3] ?? "./e2e-shots";
fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch();
const errors = [];
const map = process.env.BREAKLINE_MAP ?? "city";

for (const [width, height] of [[1280, 800], [390, 844]]) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: width < 600, isMobile: width < 600 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/status of 4\d\d/.test(m.text()) && errors.push(m.text()));
  const open = async () => {
    await page.goto(`${base}/play/breakline`);
    const frame = await (await page.locator("iframe").elementHandle()).contentFrame();
    await frame.waitForSelector("[data-ready]", { timeout: 60000 });
    return frame;
  };
  let frame = await open();
  await frame.locator(`#map-${map}`).evaluate((el) => el.click());
  const box = await frame.locator("#start").evaluate((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; });
  assert.ok(box, `the start button fits in the hub's frame at ${width}px`);
  await page.locator("iframe").screenshot({ path: `${shots}/breakline-${width}-menu.png` });
  await frame.locator("#start").click();
  await frame.waitForFunction(() => breakline.mode === "race", null, { timeout: 90000 });
  const drive = { steer: 0, brake: false, nitro: false, drift: false };
  await frame.evaluate((d) => { for (let i = 0; i < 400; i++) breakline.step(1 / 60, d); breakline.draw(1 / 60); }, drive);
  await page.locator("iframe").screenshot({ path: `${shots}/breakline-${width}-race.png` });
  const saved = page.waitForResponse((r) => /\/api\/arcade\/breakline\/runs\/.+\/score$/.test(r.url()), { timeout: 60000 });
  await frame.evaluate((d) => { breakline.sim.t = 95; breakline.sim.p.s = 6990; for (let i = 0; i < 600 && breakline.sim.state !== "done"; i++) breakline.step(1 / 60, d); for (let i = 0; i < 40; i++) breakline.draw(0.08); }, drive);
  const res = await saved;
  assert.equal(res.status(), 200, await res.text());
  await page.getByText(/Saved: \d+\/100/).waitFor();
  const scores = (await (await page.request.get(`${base}/api/me/scores`)).json()).filter((r) => r.game === "breakline");
  assert.equal(scores.length, 1);
  assert.ok(scores[0].verified === false && scores[0].raw > 0 && scores[0].raw <= 1000, "one unverified score in range");
  await page.locator("iframe").screenshot({ path: `${shots}/breakline-${width}-end.png` });
  frame = await open();
  assert.match(await frame.locator("#m-best").textContent(), /^Best time/, "the best time survives a reload");
  await ctx.close();
}
assert.deepEqual(errors, [], errors.join("\n"));
await browser.close();
console.log("breakline e2e passed");
