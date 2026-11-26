import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
await mkdir(new URL("../test-results/", import.meta.url), { recursive: true });
const base = process.env.TEST_BASE_URL || "http://127.0.0.1:5187";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname), "Local synthetic test only");
const browser = await chromium.launch({ ...(process.env.TEST_BROWSER === "chromium" ? {} : { channel: process.env.TEST_BROWSER || "msedge" }), headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (r) => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
  await page.goto(`${base}/tests/speaker-harness.html`);
  const button = page.getByRole("button", { name: "Speaker camera", exact: true });
  await button.click();
  await page.getByText("Camera capture was disabled for this meeting.").waitFor();
  await page.evaluate(async () => {
    const canvas = document.createElement("canvas"); canvas.width = 160; canvas.height = 90;
    const ctx = canvas.getContext("2d"), stream = canvas.captureStream(12), chunks = [];
    const rec = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp8" });
    rec.ondataavailable = (e) => chunks.push(e.data);
    const stopped = new Promise((r) => { rec.onstop = r; });
    const interval = setInterval(() => { ctx.fillStyle = `hsl(${performance.now() % 360} 80% 50%)`; ctx.fillRect(0, 0, 160, 90); }, 40);
    rec.start(); await new Promise((r) => setTimeout(r, 2200)); rec.stop(); await stopped;
    clearInterval(interval); stream.getTracks().forEach((t) => t.stop());
    const url = URL.createObjectURL(new Blob(chunks, { type: "video/webm" }));
    window.setSyntheticMedia({ pipUrl: url, pipStatus: "available", shareIntervals: [[0, 10]], pipIntervals: [[0, 1], [1.5, 10]] });
  });
  await button.click();
  const overlay = page.getByTestId("speaker-overlay");
  await page.waitForFunction(() => document.querySelector('[data-testid="speaker-overlay"]')?.getAttribute("aria-hidden") === "false");
  await page.evaluate(() => window.seekSynthetic(0.6));
  await page.waitForFunction(() => Math.abs(document.querySelector('[data-testid="speaker-overlay"] video').currentTime - 0.6) < 0.2);
  await page.getByText("Collapse test", { exact: true }).click();
  assert.equal(await overlay.count(), 0);
  await page.evaluate(() => window.seekSynthetic(1.7));
  await page.getByText("Collapse test", { exact: true }).click();
  await page.waitForFunction(() => { const v = document.querySelector('[data-testid="speaker-overlay"] video'); return v && Math.abs(v.currentTime - 1.7) < 0.2; });
  console.log("PASS: real React remount attaches the new camera at the main video timestamp");
  await overlay.focus(); const before = await overlay.boundingBox(); await overlay.press("ArrowLeft");
  const after = await overlay.boundingBox(); assert.ok(after.x < before.x, "Keyboard moves camera");
  await page.evaluate(() => window.seekSynthetic(1.2));
  await page.waitForFunction(() => document.querySelector('[data-testid="speaker-overlay"]').getAttribute("aria-hidden") === "true");
  console.log("PASS: unavailable camera intervals hide stale frames; keyboard movement works");
  await page.evaluate(() => window.seekSynthetic(1.7));
  for (const width of [360, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth);
    const box = await overlay.boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= width + 1);
    await page.screenshot({ path: `test-results/speaker-${width}.png` });
  }
  await button.click(); assert.equal(await overlay.count(), 0);
  assert.deepEqual(errors, []);
  console.log("PASS: optional camera fits mobile/tablet/desktop and produces no unhandled errors");
} finally { await browser.close(); }
