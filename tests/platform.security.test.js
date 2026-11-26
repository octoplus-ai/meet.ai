import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { localApi } from "../dev/api.js";
import { integrationConfig } from "../api/lib/integration-config.js";
import { deliverReport } from "../api/lib/deliver.js";

test("integration credentials cannot overwrite internal settings or target internal HTTP services", () => {
  for (const target of ["calWatch", "__proto__", "constructor", "hubspot"]) {
    assert.throws(() => integrationConfig(target, { url: "https://hooks.slack.com/services/demo" }), /unsupported/);
  }
  for (const url of ["http://hooks.slack.com/services/x", "https://127.0.0.1/services/x", "https://hooks.slack.com.evil.test/services/x", "https://user:pass@hooks.slack.com/services/x", "https://hooks.slack.com:444/services/x"]) {
    assert.throws(() => integrationConfig("slack", { url }), /not_allowed/);
  }
  assert.deepEqual(integrationConfig("slack", { url: "https://hooks.slack.com/services/test", calWatch: "secret" }), { url: "https://hooks.slack.com/services/test" });
  assert.equal(integrationConfig("slack", null), null);
});

test("custom webhook destinations require an administrator allowlist", () => {
  const previous = process.env.WEBHOOK_ALLOWED_HOSTS;
  try {
    delete process.env.WEBHOOK_ALLOWED_HOSTS;
    assert.throws(() => integrationConfig("webhook", { url: "https://automation.example.test/report" }));
    process.env.WEBHOOK_ALLOWED_HOSTS = "automation.example.test";
    assert.equal(integrationConfig("webhook", { url: "https://automation.example.test/report" }).url, "https://automation.example.test/report");
  } finally {
    if (previous === undefined) delete process.env.WEBHOOK_ALLOWED_HOSTS;
    else process.env.WEBHOOK_ALLOWED_HOSTS = previous;
  }
});

test("report delivery refuses unsupported targets and never follows webhook redirects", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => { calls.push({ url, options }); return new Response(null, { status: 204 }); });
  const rejected = await deliverReport("slack", { url: "https://localhost/private" }, {});
  assert.equal(rejected.ok, false);
  assert.equal(calls.length, 0);
  const sent = await deliverReport("slack", { url: "https://hooks.slack.com/services/test" }, { title: "Synthetic test", link: "https://example.test" });
  assert.equal(sent.ok, true);
  assert.equal(calls[0].options.redirect, "error");
  assert.ok(calls[0].options.signal);
});

test("local HTTP API enforces auth, keeps liveness private, and never falls back to SPA", async () => {
  let middleware;
  const root = fileURLToPath(new URL("..", import.meta.url));
  await localApi(root).configureServer({ middlewares: { use: (fn) => { middleware = fn; } } });
  const server = createServer((req, res) => middleware(req, res, () => { res.statusCode = 418; res.end("frontend"); }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const health = await fetch(base + "/api/health");
    assert.deepEqual(await health.json(), { ok: true, service: "octomeet" });
    assert.match(health.headers.get("cache-control"), /no-store/);
    for (const route of ["/api/meetings", "/api/health?details=1", "/api/artifacts"]) {
      const response = await fetch(base + route);
      assert.equal(response.status, 401, route);
      assert.match(response.headers.get("content-type"), /json/);
    }
    const generation = await fetch(base + "/api/document", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ meetingId: "synthetic" }) });
    assert.equal(generation.status, 401);
    const missing = await fetch(base + "/api/does-not-exist");
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { error: "not_found" });
    const crossOrigin = await fetch(base + "/api/settings", { method: "POST", headers: { Origin: "https://untrusted.test" }, body: "{}" });
    assert.equal(crossOrigin.status, 403);
    const malformed = await fetch(base + "/api/settings", { method: "POST", body: "not-json" });
    assert.equal(malformed.status, 400);
  } finally { await new Promise((resolve) => server.close(resolve)); }
});
