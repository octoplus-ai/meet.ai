import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { budgetConfiguration, takeBudget } from "../api/lib/ai-budget.js";
import { checkAIReadiness } from "../scripts/check-ai-readiness.mjs";
import maintenance from "../api/cron/ai-maintenance.js";

const originalFetch = globalThis.fetch;
const originalEnv = { ...process.env };
const env = { SUPABASE_URL: "https://db.test", SUPABASE_SERVICE_ROLE_KEY: "secret-test", AI_DAILY_BUDGET_UNITS: "1000", AI_USER_DAILY_BUDGET_UNITS: "200" };
const json = (value, status = 200) => new Response(JSON.stringify(value), { status });
const res = () => ({ statusCode: 200, setHeader() {}, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } });
afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const key of [...Object.keys(env), "CRON_SECRET"]) { if (originalEnv[key] === undefined) delete process.env[key]; else process.env[key] = originalEnv[key]; }
});

test("budget config is explicit and rejects unset, fractional, negative or unsafe limits", () => {
  assert.deepEqual(budgetConfiguration(env), { daily: 1000, userDaily: 200 });
  for (const bad of [undefined, "", "0", "-1", "1.5", "NaN", "9007199254740992"]) assert.throws(() => budgetConfiguration({ ...env, AI_DAILY_BUDGET_UNITS: bad }), { code: "limits_unavailable" });
  assert.throws(() => budgetConfiguration({ ...env, SUPABASE_SERVICE_ROLE_KEY: "" }), { code: "limits_unavailable" });
});

test("missing configuration or RPC failures never fall back to process memory", async () => {
  Object.assign(process.env, env);
  delete process.env.AI_DAILY_BUDGET_UNITS;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return json({ message: "private database failure" }, 500); };
  await assert.rejects(() => takeBudget("u1", "chat", 30), { code: "limits_unavailable" });
  assert.equal(calls, 0);
  process.env.AI_DAILY_BUDGET_UNITS = "1000";
  await assert.rejects(() => takeBudget("u1", "chat", 30), (e) => e.code === "limits_unavailable" && !e.message.includes("private database"));
  assert.equal(calls, 1);
});

test("denied daily budgets and bursts have distinct sanitized client codes", async () => {
  Object.assign(process.env, env);
  for (const code of ["budget_exhausted", "rate_limited"]) {
    globalThis.fetch = async () => json({ ok: false, error: code });
    await assert.rejects(() => takeBudget("u1", "chat", 30), { status: 429, code });
  }
});

test("readiness only calls the metadata RPC and reports permission/config problems without secrets", async () => {
  let calls = 0;
  const fetchImpl = async (url, options) => {
    calls++;
    assert.equal(url, "https://db.test/rest/v1/rpc/ai_limits_readiness");
    assert.equal(options.body, "{}"); assert.equal(options.redirect, "error");
    return json({ ok: true, schemaVersion: 1, privateTables: true, privateFunctions: true, privateCoreTables: true, requiredIndexes: true });
  };
  assert.deepEqual(await checkAIReadiness({ env, fetchImpl }), { ok: true, failures: [] });
  assert.equal(calls, 1);
  const missing = await checkAIReadiness({ env: {}, fetchImpl });
  assert.equal(missing.ok, false); assert.equal(calls, 1);
  const unsafe = await checkAIReadiness({ env, fetchImpl: async () => json({ ok: true, schemaVersion: 1, privateTables: true, privateFunctions: false, privateCoreTables: false, requiredIndexes: true, secret: "secret-test" }) });
  assert.deepEqual(unsafe.failures, ["ai_functions_not_private", "core_tables_not_private"]);
  assert.doesNotMatch(JSON.stringify(unsafe), /secret-test/);
});

test("maintenance rejects forged cron, missing secret and non-GET; authenticated call only reclaims locally persisted state", async () => {
  let calls = 0;
  Object.assign(process.env, env);
  globalThis.fetch = async (url) => { calls++; assert.match(String(url), /rpc\/ai_limits_maintenance$/); return json({ ok: true, reclaimed: 2 }); };
  delete process.env.CRON_SECRET;
  let response = res(); await maintenance({ method: "GET", headers: { "x-vercel-cron": "1" } }, response);
  assert.equal(response.statusCode, 401); assert.equal(calls, 0);
  process.env.CRON_SECRET = "cron-test";
  response = res(); await maintenance({ method: "POST", headers: { authorization: "Bearer cron-test" } }, response);
  assert.equal(response.statusCode, 405); assert.equal(calls, 0);
  response = res(); await maintenance({ method: "GET", headers: { authorization: "Bearer cron-test" } }, response);
  assert.equal(response.statusCode, 200); assert.equal(response.body.reclaimed, 2); assert.equal(calls, 1);
});
