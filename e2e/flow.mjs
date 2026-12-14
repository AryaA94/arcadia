// End-to-end check of the whole hub in a real browser. Needs the app running (default http://localhost:8000
// serving the built frontend, dev login on). Usage: node e2e/flow.mjs [baseUrl] [screenshotDir]
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright"); // resolves a local or global install
import assert from "node:assert/strict";
import fs from "node:fs";

const base = process.argv[2] ?? "http://localhost:8000";
const shots = process.argv[3] ?? "./e2e-shots";
fs.mkdirSync(shots, { recursive: true });
const stamp = Date.now().toString(36);
const errors = [];

const browser = await chromium.launch();
async function newPlayer(name, viewport = { width: 390, height: 844 }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on("console", (m) => m.type() === "error" && errors.push(`${name}: ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(base);
  return { ctx, page };
}
async function signIn(page, name) {
  await page.getByRole("link", { name: "Profile" }).last().click();
  await page.getByPlaceholder("Name").fill(name);
  await page.getByRole("button", { name: "Sign in for testing" }).click();
  await page.getByRole("heading", { name }).waitFor();
}

// 1. Mobile, signed out
const a = await newPlayer(`Ada ${stamp}`);
const pa = a.page;
await pa.getByRole("heading", { name: "Store" }).waitFor();
assert.equal(await pa.getByRole("navigation", { name: "Main" }).filter({ visible: true }).count(), 1, "one nav visible on mobile");
assert.equal(await pa.getByRole("complementary", { name: "Social" }).isVisible(), false, "social panel is desktop-only");
await pa.screenshot({ path: `${shots}/01-store-signed-out-mobile.png` });

// 2. Sign in
await signIn(pa, `Ada ${stamp}`);
await pa.getByRole("link", { name: "Today" }).last().click();
await pa.getByText("Number Hunt").first().waitFor();

// 3. Verified dummy game: bisect using the server's higher/lower hints
await pa.goto(`${base}/play/dummy-verified`);
let lo = 1, hi = 100;
for (let i = 0; i < 7; i++) {
  const mid = Math.floor((lo + hi) / 2);
  await pa.getByLabel("Your guess").fill(String(mid));
  await pa.getByRole("button", { name: "Guess" }).click();
  await pa.getByText(String(mid), { exact: true }).first().waitFor();
  const row = pa.locator("ol li").filter({ hasText: new RegExp(`^${mid}`) }).first();
  const text = await row.innerText();
  if (text.includes("Correct")) break;
  if (text.includes("higher")) lo = mid + 1; else hi = mid - 1;
}
await pa.getByText("Verified by the server").waitFor();
await pa.getByText(/Achievement unlocked/).first().waitFor(); // the server awarded First steps (and First hunt) for this verified win
const hunt = Number(await pa.getByTestId("result-points").innerText());
assert.ok(hunt > 0, "won Number Hunt");
await pa.screenshot({ path: `${shots}/02-number-hunt-done-mobile.png`, fullPage: true });

// 4. Westerndle is a partner game: the hub opens its own site, in a new tab, with a signed token attached
let westerndleUrl = null;
await a.ctx.route("https://westerndle.onrender.com/**", (r) => { westerndleUrl = r.request().url(); r.fulfill({ contentType: "text/html", body: "<html><body>stand-in Westerndle</body></html>" }); });
await pa.goto(`${base}/play/westerndle`);
await pa.screenshot({ path: `${shots}/03-westerndle-mobile.png`, fullPage: true });
const [gameTab] = await Promise.all([a.ctx.waitForEvent("page"), pa.getByRole("button", { name: /Westerndle/ }).click()]);
await gameTab.getByText("stand-in Westerndle").waitFor();
assert.ok(westerndleUrl && new URL(westerndleUrl).searchParams.get("arcadia"), "opened Westerndle with a token");
assert.ok(new URL(westerndleUrl).searchParams.get("arcadia_code"), "and with the one-time code for the partner API");
assert.equal(await gameTab.evaluate(() => window.opener), null, "the game's tab has no handle back to the hub");
assert.match(pa.url(), /\/play\/westerndle$/, "the hub stays where it was");
await gameTab.close();

// 5. Sandboxed arcade game through the SDK, in the real sandboxed iframe
await pa.goto(`${base}/play/dummy-arcade`);
const frameEl = pa.locator("iframe");
assert.equal(await frameEl.getAttribute("sandbox"), "allow-scripts");
const frame = pa.frameLocator("iframe");
await frame.getByText("Your score will be saved as unverified.").waitFor();
await frame.getByRole("button", { name: "Start" }).click();
const t0 = Date.now();
while (Date.now() - t0 < 10400) {
  // dispatch the pointer event to the element itself: a coordinate click on a phone-sized screen can land on the fixed tab bar that overlaps the game
  await frame.locator("#target").dispatchEvent("pointerdown", undefined, { timeout: 500 }).catch(() => {});
  await pa.waitForTimeout(250); // human speed: a faster bot would exceed the game's declared maximum and be refused
}
await pa.getByText(/Saved: \d+\/100/).waitFor({ timeout: 20000 }).catch(async (e) => {
  // Say what the page showed instead (a refusal from the server reads "Not saved: ..."), so a failure explains itself.
  throw new Error(`the arcade score was not saved; the page said: ${JSON.stringify(await pa.locator("main").innerText())}\n${e.message}`);
});
await pa.screenshot({ path: `${shots}/04-arcade-saved-mobile.png` });
// the sandboxed game cannot read the hub's cookie or storage
const sandboxLeak = await frameEl.elementHandle().then((h) => h.contentFrame()).then((f) => f.evaluate(() => { try { return document.cookie + localStorage.length; } catch (e) { return "blocked:" + e.name; } }));
assert.match(sandboxLeak, /^blocked:/, "sandboxed game can't touch storage/cookies");

// 6. League: only the verified score counts
await pa.getByRole("link", { name: "Compete" }).last().click();
await pa.getByLabel("New league").fill(`Lab ${stamp}`);
await pa.getByRole("button", { name: "Create league" }).click();
await pa.getByRole("tab", { name: "Today" }).click();
const row = pa.locator("ol li").filter({ hasText: "(you)" });
await row.waitFor();
const leaguePoints = Number((await row.getByTestId("league-points").innerText()).trim());
assert.ok(leaguePoints >= hunt && leaguePoints <= 100 + hunt, "league total shows verified points");
const arcadePoints = Number((await pa.evaluate(async () => (await (await fetch("/api/me/scores")).json()).find((s) => !s.verified).points)));
const verifiedSum = await pa.evaluate(async () => (await (await fetch("/api/me/scores")).json()).filter((s) => s.verified).reduce((n, s) => n + s.points, 0));
assert.equal(leaguePoints, verifiedSum, `league (${leaguePoints}) equals verified scores only; the arcade score of ${arcadePoints} is excluded`);
await pa.screenshot({ path: `${shots}/05-league-mobile.png`, fullPage: true });
const code = (await pa.getByRole("button", { name: "Copy invite code" }).innerText()).replace(/.*code /, "").trim();

// 7. Second player on desktop joins the league and befriends the first
const b = await newPlayer(`Ben ${stamp}`, { width: 1280, height: 800 });
const pb = b.page;
await signIn(pb, `Ben ${stamp}`);
assert.equal(await pb.getByRole("navigation", { name: "Main" }).filter({ visible: true }).count(), 1, "side nav on desktop");
await pb.getByRole("link", { name: "Compete" }).first().click();
await pb.getByLabel("Join with a code").fill(code);
await pb.getByRole("button", { name: "Join league" }).click();
await pb.getByRole("tab", { name: "Today" }).click();
await pb.getByText(`Ada ${stamp}`).waitFor();
await pb.screenshot({ path: `${shots}/06-league-desktop.png` });
await pb.getByRole("navigation", { name: "Compete" }).getByRole("link", { name: "Friends" }).click();
const adaCode = await pa.getByRole("navigation", { name: "Compete" }).getByRole("link", { name: "Friends" }).click().then(() => pa.getByTestId("friend-code").innerText());
await pb.getByLabel("Add a friend").fill(adaCode);
await pb.getByRole("button", { name: "Add" }).click();
await pb.getByText("Request sent.").waitFor();
await pa.reload();
await pa.getByRole("button", { name: `Accept Ben ${stamp}` }).click();
await pa.getByText(`Ben ${stamp}`).first().waitFor();
await pb.reload();
await pb.getByText(`Ada ${stamp}`).first().waitFor();
await pb.screenshot({ path: `${shots}/07-friends-desktop.png` });

// 8. Profile trace and desktop Today
await pa.getByRole("link", { name: "Profile" }).last().click();
await pa.getByRole("img", { name: "Score trace" }).or(pa.getByRole("img", { name: "Recent scores" })).first().waitFor();
await pa.screenshot({ path: `${shots}/08-profile-mobile.png`, fullPage: true });
await pb.getByRole("link", { name: "Today" }).first().click();
await pb.screenshot({ path: `${shots}/09-today-desktop.png` });

await browser.close();
assert.deepEqual(errors, [], "no console errors");
console.log("e2e ok", { hunt, leaguePoints, arcadePoints });
