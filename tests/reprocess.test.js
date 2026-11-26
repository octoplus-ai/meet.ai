import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
Object.assign(process.env, { SUPABASE_URL: "https://db.test", SUPABASE_SERVICE_ROLE_KEY: "fixture", APP_ALLOWED_EMAILS: "owner@example.test", ANTHROPIC_API_KEY: "fixture", AI_DAILY_BUDGET_UNITS: "1000", AI_USER_DAILY_BUDGET_UNITS: "1000" });
const { default: stale } = await import("../api/reprocess-stale.js");
const { default: reprocess } = await import("../api/recall/reprocess.js");
const original = globalThis.fetch;
afterEach(() => { globalThis.fetch = original; });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const req = { method: "POST", headers: { cookie: "om_session=fixture" }, body: { meetingId: "m1" } };
const res = () => ({ statusCode: 200, setHeader() {}, status(n) { this.statusCode = n; return this; }, json(body) { this.body = body; return this; } });
function fixture({ denied = false, dbFailure = false } = {}) {
  let calls = 0, saved;
  globalThis.fetch = async (url, options = {}) => {
    const path = new URL(url).pathname, body = options.body ? JSON.parse(options.body) : {};
    if (path.endsWith("/sessions")) return json([{ user_id: "u1" }]);
    if (path.endsWith("/app_users")) return json([{ id: "u1", email: "owner@example.test" }]);
    if (path.endsWith("/meetings")) {
      if (dbFailure) return json({ error: "sensitive-db-detail" }, 500);
      if (String(url).includes("status=eq.done")) assert.match(String(url), /select=id,user_id,status,stage_info/);
      return json([{ id: "m1", user_id: "u1", status: "done", title: "Fixture", capture_mode: "inhouse_bot", reports: [{ report_version: 1 }] }]);
    }
    if (path.endsWith("/reports")) return json([{ transcript: "[00:01] Test: This recorded source contains enough text to analyze safely.", coaching: {} }]);
    if (path.endsWith("/rpc/ai_take_budget")) { assert.equal(body.p_user_id, "u1"); return json(denied ? { ok: false, error: "budget_exhausted" } : { ok: true }); }
    if (path.endsWith("/rpc/ai_save_media_report")) { saved = body; return json({ ok: true }); }
    if (path === "/v1/messages") { calls++; return json({ content: [{ type: "text", text: JSON.stringify({ summary: "Validated synthetic summary", participants: [], scores: {} }) }] }); }
    throw new Error("Unexpected external request");
  };
  return { get calls() { return calls; }, get saved() { return saved; } };
}
test("stale analysis includes its owner and does not count budget failures as completed", async () => {
  const f = fixture({ denied: true }), response = res(); await stale(req, response);
  assert.equal(response.body.updated, 0); assert.equal(response.body.remaining, 1);
  assert.equal(response.body.errors[0].error, "budget_exhausted"); assert.equal(f.calls, 0);
});
test("reprocess hides raw database errors", async () => {
  fixture({ dbFailure: true }); const response = res(); await reprocess(req, response);
  assert.equal(response.statusCode, 503); assert.equal(JSON.stringify(response.body).includes("sensitive-db-detail"), false);
});
test("in-house report reprocess uses its preserved transcript without querying Recall", async () => {
  const f = fixture(), response = res(); await reprocess(req, response);
  assert.equal(response.body.processed, 1); assert.equal(f.calls, 1);
  assert.equal(f.saved.p_meeting_id, "m1"); assert.equal(f.saved.p_report.summary, "Validated synthetic summary");
});
