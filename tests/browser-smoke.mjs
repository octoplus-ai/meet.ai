// Isolated local browser checks; no real login, provider, billing or email calls.
// Uses the pinned project dependency; never needs a sibling checkout.
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
await mkdir(new URL("../test-results/", import.meta.url), { recursive: true });
const base = process.env.TEST_BASE_URL || "http://127.0.0.1:5187";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname), "Only run smoke checks on localhost");
const browser = await chromium.launch({ ...(process.env.TEST_BROWSER === "chromium" ? {} : { channel: process.env.TEST_BROWSER || "msedge" }), headless: true });
const errors = [];
try {
  const context = await browser.newContext();
  await context.route("**/*", (route) => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem("octomeet:authed", "true");
    localStorage.setItem("cadence:authed", "true");
  });
  for (const width of [360, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(base);
    await page.getByRole("button", { name: /Google/i }).waitFor();
    assert.equal(await page.locator('input[type="email"]').count(), 0, "No fake email sign-in");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `Login fits ${width}px`);
    await page.screenshot({ path: `test-results/login-${width}.png` });
  }
  console.log("PASS: private login rejects browser-stored authentication at 360/768/1280px");

  let imported = false;
  let importError = false;
  let settingsFail = false;
  let sharingSaveFail = false;
  let importPayload;
  const mockUser = { id: "test-owner", name: "Audit Test", email: "audit@example.test", plan: "pro" };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    let body = {};
    if (url.pathname === "/api/me") body = { user: mockUser, gmailReady: true };
    else if (url.pathname === "/api/meetings") body = { meetings: imported ? [{ id: "test-import", user_id: "test-owner", title: "Pasted transcript", source: "Upload", status: "done", start_time: "2026-10-12T12:00:00Z", reports: [{ summary: "Persisted synthetic report", transcript: "[00:00] Test: Synthetic transcript" }] }] : [] };
    else if (url.pathname === "/api/transcript-import") {
      if (importError) return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "ai_credentials_invalid", message: "La clave del proveedor de IA no es válida. El administrador debe actualizar la integración." }) });
      importPayload = route.request().postDataJSON(); imported = true;
      body = { ok: true, meetingId: "test-import" };
    } else if (url.pathname === "/api/settings") {
      if (settingsFail || (sharingSaveFail && route.request().method() === "POST")) return route.fulfill({ status: 503, contentType: "application/json", body: "{}" });
      body = { auto_join: false, sharing_prefs: { autoRecap: false } };
    }
    else if (url.pathname === "/api/calendar/events") body = { events: [] };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.reload();
  await page.getByRole("button", { name: /Upload/i }).first().waitFor();
  await page.getByRole("button", { name: /Upload/i }).first().click();
  await page.getByRole("button", { name: /paste a transcript/i }).click();
  await page.locator("textarea").fill("[00:00] Test: We agreed to review the release before launching.\n[00:10] Partner: I will confirm the test results tomorrow.");
  await page.getByRole("button", { name: "Generate report", exact: true }).click();
  await page.getByText("Transcripción guardada y analizada.", { exact: false }).waitFor();
  assert.match(importPayload.transcript, /review the release/);
  await page.getByText("Pasted transcript", { exact: true }).first().waitFor();
  assert.equal(imported, true);
  console.log("PASS: transcript UI sends server import and confirms only the persisted result (mock API)");
  await page.reload();
  await page.getByText("Pasted transcript", { exact: true }).first().waitFor();
  console.log("PASS: persisted report reloads from API without local demo data");
  for (const width of [360, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `Dashboard fits ${width}px`);
    const upload = await page.getByRole("button", { name: "Upload", exact: true }).boundingBox();
    assert.ok(upload.x >= 0 && upload.x + upload.width <= width, "Upload remains inside viewport");
    assert.ok(await page.getByText("Pasted transcript", { exact: true }).first().evaluate((el) => el.clientWidth > 100), "Report title is not compressed on mobile");
    await page.screenshot({ path: `test-results/dashboard-${width}.png` });
  }
  sharingSaveFail = true;
  const sharing = page.getByRole("switch", { name: "Auto-share with participants" });
  await sharing.click();
  await page.getByText("Could not save sharing preference. Try again.", { exact: false }).waitFor();
  assert.equal(await sharing.getAttribute("aria-checked"), "false");
  console.log("PASS: failed auto-share save preserves the prior setting");
  importError = true;
  await page.getByRole("button", { name: /Upload/i }).first().click();
  await page.getByRole("button", { name: /paste a transcript/i }).click();
  await page.locator("textarea").fill("[00:00] Test: This synthetic request checks a provider failure.");
  await page.getByRole("button", { name: "Generate report", exact: true }).click();
  await page.getByText("La clave del proveedor de IA no es válida.", { exact: false }).waitFor();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  console.log("PASS: provider failure is visible and never reports generation success");
  settingsFail = true;
  await page.locator("aside").hover();
  await page.locator("aside").getByRole("button").filter({ hasText: "Audit Test" }).click();
  await page.getByRole("button", { name: /^Account Settings$/i }).click();
  await page.getByText("Could not load account preferences.", { exact: false }).waitFor();
  await page.mouse.move(1100, 400);
  await page.waitForFunction(() => document.querySelector("aside").getBoundingClientRect().width < 100);
  await page.getByRole("button", { name: "Recording", exact: true }).click();
  assert.equal(await page.locator("fieldset[disabled]").count(), 1);
  console.log("PASS: failed preference loading disables controls instead of saving default settings");
  assert.deepEqual(errors, [], "No unhandled browser errors");
  await context.close();
} finally { await browser.close(); }
