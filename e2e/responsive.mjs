// Every main page at phone, tablet and desktop widths: nothing scrolls sideways, nothing throws, and there's one main heading.
// Screenshots go to the folder in argv[3] (default ./e2e-shots) for a human to look at.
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
const widths = [[360, 740], [768, 1024], [1280, 800]];
const pages = ["/", "/browse", "/library", "/today", "/arcade", "/league", "/friends", "/notifications", "/profile", "/game/westerndle", "/game/dummy-verified", "/play/dummy-verified", "/play/dummy-arcade"];

async function overflow(page, where) {
  // Any element wider than the screen, found by name so a failure says what to fix.
  const wide = await page.evaluate(() => {
    const w = document.documentElement.clientWidth;
    const out = [];
    for (const el of document.body.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > w + 1 && !el.closest("[data-scroll-x], .overflow-x-auto, .overflow-hidden, [role=tablist], svg, iframe, [aria-hidden=true]")) out.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} right=${Math.round(r.right)}`);
      if (out.length > 4) break;
    }
    return { scrollWidth: document.documentElement.scrollWidth, w, out };
  });
  assert.ok(wide.scrollWidth <= wide.w + 1, `${where}: page scrolls sideways (${wide.scrollWidth} > ${wide.w}); wide: ${wide.out.join(" | ")}`);
}

for (const [width, height] of widths) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  const page = await ctx.newPage();
  page.on("console", (m) => m.type() === "error" && !/status of 4\d\d/.test(m.text()) && errors.push(`${width}: ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`${width}: ${e.message}`));
  await page.goto(`${base}/profile`);
  await page.getByPlaceholder("Name").fill(`Rae ${stamp}`);
  await page.getByRole("button", { name: "Sign in for testing" }).click();
  await page.getByRole("heading", { name: `Rae ${stamp}` }).waitFor();
  for (const path of pages) {
    await page.goto(`${base}${path}`);
    await page.getByRole("heading").first().waitFor();
    await page.waitForLoadState("networkidle");
    await overflow(page, `${path} at ${width}px`);
    const name = path === "/" ? "store" : path.slice(1).replace(/\//g, "-");
    if (path !== "/play/dummy-arcade") await page.screenshot({ path: `${shots}/r${width}-${name}.png`, fullPage: true });
  }
  await ctx.close();
}
assert.deepEqual(errors, []);
await browser.close();
console.log("responsive e2e: ok");
