// Real browser -> local HTTP -> production handler -> mocked DB/storage.
// No provider/network credentials or external requests; fixture stays in memory.
import { createServer } from "node:http";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import access from "../api/media/access.js";
import { MAX_MEDIA_CHUNK } from "../api/lib/media.js";

Object.assign(process.env, {
  APP_ALLOWED_EMAILS: "owner@example.test", R2_ACCOUNT_ID: "1".repeat(32),
  R2_ACCESS_KEY_ID: "fixture-key", R2_SECRET_ACCESS_KEY: "fixture-not-real",
  R2_BUCKET: "fixture-legacy", R2_PRIVATE_BUCKET: "fixture-private",
});
const bytes = Buffer.alloc(MAX_MEDIA_CHUNK + 257, 83);
bytes[bytes.length - 1] = 19;
let revoked = false, storageCalls = 0;
const json = (value) => new Response(JSON.stringify(value));
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(input);
  if (url.pathname.includes("/rest/v1/sessions")) return json(revoked ? [] : [{ user_id: "u1" }]);
  if (url.pathname.includes("/rest/v1/app_users")) return json([{ id: "u1", email: "owner@example.test" }]);
  if (url.pathname.includes("/rest/v1/meetings")) return json([{ id: "m1", user_id: "u1", status: "done", capture_mode: "inhouse_bot", recording_url: "r2:private/u1/m1/recording.mp4" }]);
  assert.equal(url.hostname, `${"1".repeat(32)}.r2.cloudflarestorage.com`, "No external requests allowed");
  storageCalls++;
  assert.equal(options.redirect, "manual");
  if (options.method === "HEAD") return new Response(null, { headers: { "Content-Type": "video/mp4", "Content-Length": String(bytes.length) } });
  const range = options.headers.Range;
  if (!range) return new Response(bytes, { headers: { "Content-Type": "video/mp4", "Content-Length": String(bytes.length) } });
  const [, a, b] = /^bytes=(\d+)-(\d+)$/.exec(range);
  const start = Number(a), end = Math.min(Number(b), bytes.length - 1);
  if (start >= bytes.length) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${bytes.length}` } });
  return new Response(bytes.subarray(start, end + 1), { status: 206, headers: { "Content-Type": "video/mp4", "Content-Length": String(end - start + 1), "Content-Range": `bytes ${start}-${end}/${bytes.length}` } });
};
const server = createServer(async (req, res) => {
  if (req.url === "/") { res.setHeader("Content-Type", "text/html"); res.end("<!doctype html><title>Local media contract test</title>"); return; }
  if (!req.url.startsWith("/api/media/access?")) { res.writeHead(404).end(); return; }
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(body)); return res; };
  await access(req, res);
});
let browser;
try {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ ...(process.env.TEST_BROWSER === "chromium" ? {} : { channel: process.env.TEST_BROWSER || "msedge" }), headless: true });
  const context = await browser.newContext();
  await context.addCookies([{ name: "om_session", value: "fixture-session", url: base }]);
  await context.route("**/*", (route) => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  const page = await context.newPage(); await page.goto(base);
  const get = (headers = {}, method = "GET") => page.evaluate(async ({ headers, method }) => {
    const r = await fetch("/api/media/access?meetingId=m1&kind=recording", { headers, method });
    const bytes = new Uint8Array(await r.arrayBuffer());
    return { status: r.status, length: bytes.length, last: bytes.at(-1), contentLength: r.headers.get("content-length"), contentRange: r.headers.get("content-range"), location: r.headers.get("location"), cache: r.headers.get("cache-control") };
  }, { headers, method });
  const full = await get();
  assert.equal(full.status, 200); assert.equal(full.length, bytes.length); assert.equal(full.last, 19);
  assert.equal(full.contentLength, String(bytes.length)); assert.equal(full.contentRange, null); assert.equal(full.location, null);
  assert.match(full.cache, /private.*no-store/);
  const first = await get({ Range: "bytes=0-" });
  assert.equal(first.status, 206); assert.equal(first.length, MAX_MEDIA_CHUNK);
  assert.equal(first.contentRange, `bytes 0-${MAX_MEDIA_CHUNK - 1}/${bytes.length}`);
  const tail = await get({ Range: `bytes=${MAX_MEDIA_CHUNK}-` });
  assert.equal(tail.status, 206); assert.equal(tail.length, 257); assert.equal(tail.last, 19);
  const head = await get({}, "HEAD"); assert.equal(head.status, 200); assert.equal(head.length, 0); assert.equal(head.contentLength, String(bytes.length));
  const unsatisfiable = await get({ Range: "bytes=999999999-" }); assert.equal(unsatisfiable.status, 416);
  const beforeRevocation = storageCalls; revoked = true;
  const denied = await get({ Range: "bytes=0-" }); assert.equal(denied.status, 401); assert.equal(storageCalls, beforeRevocation);
  console.log("PASS: browser -> real HTTP handler delivers full >4MiB GET, bounded 206 ranges, exact tail, HEAD/416 and immediate session revocation without provider URL exposure");
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
  globalThis.fetch = originalFetch;
}
