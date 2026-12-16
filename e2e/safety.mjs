// Browser check of player safety and the admin area: report, block, suspend, restore, audit, and account deletion.
// Needs the app running in dev mode with ARCADIA_ADMIN_EMAILS=boss@dev.local (e2e/run.sh does both).
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)("playwright");

const base = process.argv[2] ?? "http://localhost:8000";
const stamp = Date.now().toString(36).slice(-5);
const names = { alice: `Alice${stamp}`, bob: `Bob${stamp}`, boss: "Boss" };
const errors = [];
const browser = await chromium.launch();

async function player(name) {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 800 } });
  const page = await ctx.newPage();
  page.on("console", (m) => m.type() === "error" && !/status of 4\d\d/.test(m.text()) && errors.push(`${name}: ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(`${base}/profile`);
  await page.getByPlaceholder("Name").fill(name);
  await page.getByRole("button", { name: "Sign in for testing" }).click();
  await page.getByRole("heading", { name }).waitFor();
  return { ctx, page };
}

const alice = await player(names.alice);
const bob = await player(names.bob);
const boss = await player(names.boss);

// Not an admin: the page says so, and the server agrees.
await alice.page.goto(`${base}/admin`);
await alice.page.getByText("This area is for administrators.").waitFor();
assert.equal((await alice.page.request.get(`${base}/api/admin/overview`)).status(), 403);

// Befriend through the UI.
await bob.page.goto(`${base}/friends`);
const bobCode = await bob.page.getByTestId("friend-code").innerText();
await alice.page.goto(`${base}/friends`);
await alice.page.getByPlaceholder("Their code").fill(bobCode);
await alice.page.getByRole("button", { name: "Add", exact: true }).click();
await alice.page.getByText("Request sent.").waitFor();
await bob.page.reload();
await bob.page.getByRole("button", { name: `Accept ${names.alice}` }).click();
await alice.page.reload();
await alice.page.getByText(names.bob).first().waitFor();

// Alice reports Bob.
await alice.page.getByRole("button", { name: `Report ${names.bob}` }).click();
await alice.page.getByLabel("Details (optional)").fill("e2e test report");
await alice.page.getByRole("button", { name: "Send report" }).click();
await alice.page.getByText(/An admin will look at it/).waitFor();

// The admin sees it and suspends Bob with a reason.
await boss.page.goto(`${base}/admin`);
await boss.page.getByText(`Player: ${names.bob}`).waitFor();
await boss.page.getByText("“e2e test report”").waitFor();
await boss.page.getByRole("button", { name: "Suspend player" }).click();
await boss.page.getByLabel(/Reason to suspend player/i).fill("e2e: testing suspension");
await boss.page.getByRole("button", { name: "Confirm" }).click();
await boss.page.getByRole("button", { name: "Mark actioned" }).click();
await boss.page.getByText("Nothing waiting.").waitFor();

// Bob is locked out at once; the server refuses him too.
await bob.page.reload();
await bob.page.getByRole("heading", { name: "Account suspended" }).waitFor();
assert.equal((await bob.page.request.get(`${base}/api/games`)).status(), 403);

// The admin restores him from the Users tab.
await boss.page.getByRole("tab", { name: "Users" }).click();
await boss.page.getByLabel("Search users").fill(names.bob);
await boss.page.getByRole("button", { name: "Restore" }).click();
await boss.page.getByRole("button", { name: /Suspend/ }).waitFor();
await bob.page.reload();
await bob.page.getByRole("link", { name: "Profile" }).last().waitFor();

// The audit log recorded all of it.
await boss.page.getByRole("tab", { name: "Audit" }).click();
for (const action of ["user.ban", "user.unban", "report.resolve"]) await boss.page.getByText(action, { exact: true }).first().waitFor();

// Alice blocks Bob, then deletes her own account.
// blocking is a press-and-hold: a quick click does nothing, holding it does
const blockBtn = alice.page.getByRole("button", { name: `Block ${names.bob}` });
await blockBtn.click();
await alice.page.waitForTimeout(300);
assert.ok(await blockBtn.isVisible(), "a quick click must not block anyone");
await blockBtn.hover();
await alice.page.mouse.down();
await alice.page.waitForTimeout(1000);
await alice.page.mouse.up();
await alice.page.getByRole("button", { name: `Unblock ${names.bob}` }).waitFor();
await alice.page.goto(`${base}/profile`);
await alice.page.getByRole("button", { name: /Delete account/ }).click();
await alice.page.getByLabel("Type DELETE to confirm").fill("DELETE");
await alice.page.getByRole("button", { name: "Delete forever" }).click();
await alice.page.getByText(/Sign in to keep your scores/).waitFor();
assert.equal((await alice.page.request.get(`${base}/api/me`)).ok(), true);
assert.equal((await alice.page.request.get(`${base}/api/me`).then((r) => r.json())).user, null);

assert.deepEqual(errors, [], `browser errors: ${errors.join(" | ")}`);
await browser.close();
console.log("safety e2e passed");
