// Checks the installable-app pieces in a real browser. Usage: node e2e/pwa.mjs [baseUrl]
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)("playwright");
const base = process.argv[2] ?? "http://localhost:8000";

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto(base);
await page.getByRole("heading", { name: "Today" }).waitFor();

// 1. The service worker installs and takes control
await page.evaluate(() => navigator.serviceWorker.ready);
await page.reload();
await page.waitForFunction(() => navigator.serviceWorker.controller !== null);

// 2. Chromium agrees the app is installable (it reports a list of problems; it should be empty)
const cdp = await ctx.newCDPSession(page);
const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
assert.deepEqual(installabilityErrors, [], "installability errors: " + JSON.stringify(installabilityErrors));
const { url, data, errors: manifestErrors } = await cdp.send("Page.getAppManifest");
assert.deepEqual(manifestErrors, []);
const m = JSON.parse(data);
assert.equal(m.display, "standalone");
assert.ok(url.endsWith("/manifest.webmanifest"));
for (const icon of m.icons) {
  const r = await page.request.get(base + icon.src);
  assert.equal(r.status(), 200, icon.src);
  assert.equal(r.headers()["content-type"], "image/png");
}

// 3. What the worker cached: the hashed assets and the offline page, never the API
const cached = await page.evaluate(async () => {
  const out = [];
  for (const name of await caches.keys()) for (const req of await (await caches.open(name)).keys()) out.push(new URL(req.url).pathname);
  return out;
});
assert.ok(cached.includes("/offline.html"));
assert.ok(cached.some((p) => p.startsWith("/assets/")));
assert.ok(!cached.some((p) => p.startsWith("/api/")), "the API must never be cached: " + cached.join(","));

// 4. Offline: a page load shows the offline page instead of the browser's error
await ctx.setOffline(true);
await page.goto(base + "/league").catch(() => {});
await page.getByRole("heading", { name: "You're offline" }).waitFor();
await ctx.setOffline(false);

// 5. Online again, and a sandboxed game frame still loads through the worker, with its own CSP
await page.goto(base + "/play/dummy-arcade");
const frame = page.frameLocator("iframe");
await frame.getByRole("button", { name: "Start" }).waitFor();

await browser.close();
assert.deepEqual(errors, []);
console.log("pwa ok", { cached: cached.length });
