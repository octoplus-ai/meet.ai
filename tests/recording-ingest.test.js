import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
process.env.SUPABASE_URL = "https://db.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-only";
process.env.BOT_INGEST_SECRET = "test-ingest";
process.env.ANTHROPIC_API_KEY = "synthetic";
process.env.AI_DAILY_BUDGET_UNITS = "1000";
process.env.AI_USER_DAILY_BUDGET_UNITS = "1000";
const { default: ingest } = await import("../api/bot/ingest.js");
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const json = (v, status = 200) => new Response(JSON.stringify(v), { status });
const response = () => ({ statusCode: 200, status(n) { this.statusCode = n; return this; }, json(body) { this.body = body; return this; } });
function fixture(status = "processing") {
  const meeting = { id: "m1", user_id: "u1", status, stage_info: {} };
  let report = null, providerCalls = 0;
  globalThis.fetch = async (url, options = {}) => {
    const path = new URL(url).pathname, body = options.body ? JSON.parse(options.body) : {};
    if (path === "/v1/messages") { providerCalls++; return json({ error: { message: "synthetic authentication failure" } }, 401); }
    if (path.endsWith("/rpc/ai_take_budget")) return json({ ok: true });
    if (path.endsWith("/app_users")) return json([{email:"santiago@octoplusteam.com"}]);
    if (path.endsWith("/rpc/ai_save_media_report")) {
      if (meeting.status === "skipped" || meeting.stage_info?.deletion) return json({ ok: false });
      Object.assign(meeting,body.p_patch || {});
      if (body.p_report) report = { ...(report || {}), ...body.p_report };
      return json({ ok: true });
    }
    if (path.endsWith("/meetings")) { if (options.method === "PATCH") Object.assign(meeting, body); return json([meeting]); }
    if (path.endsWith("/reports")) {
      if (options.method === "POST") report = { ...(report || {}), ...body };
      if (options.method === "PATCH") Object.assign(report, body);
      return json(report ? [report] : []);
    }
    throw new Error("Unexpected outbound request");
  };
  return { meeting, get report() { return report; }, get providerCalls() { return providerCalls; } };
}
const payload = { meetingId: "m1", recordingUrl: "r2:private/u1/m1/recording.mp4", pipUrl: "r2:private/u1/m1/pip.mp4", pipStatus: "available", shareIntervals: [[0, 20]], pipIntervals: [[2, 18]], durationMin: 1 };
const request = (body) => ({ method: "POST", headers: { authorization: "Bearer test-ingest" }, body });

test("silent meeting keeps main and camera metadata without calling AI", async () => {
  const f = fixture(), res = response(); await ingest(request({ ...payload, turns: [] }), res);
  assert.equal(res.statusCode, 200); assert.equal(res.body.skipped, "no transcript");
  assert.equal(f.meeting.recording_url, payload.recordingUrl);
  assert.equal(f.meeting.stage_info.media.pipUrl, payload.pipUrl);
  assert.deepEqual(f.report.coaching.pipIntervals, [[2, 18]]); assert.equal(f.providerCalls, 0);
});
test("provider failure keeps original transcript and media for a safe retry", async () => {
  const f = fixture(), res = response(); await ingest(request({ ...payload, turns: [{ t: "00:01", speaker: "Test", text: "This source must survive an AI failure." }] }), res);
  assert.equal(res.statusCode, 500); assert.match(f.report.transcript, /must survive/);
  assert.equal(f.meeting.stage_info.media.pipStatus, "available"); assert.equal(f.providerCalls, 1);
  assert.equal(JSON.stringify(res.body).includes("synthetic"), false);
});
test("media-only completion updates a done meeting without AI or status changes", async () => {
  const f = fixture("done"), res = response(); await ingest(request({ ...payload, mediaOnly: true }), res);
  assert.equal(res.statusCode, 200); assert.equal(res.body.mediaOnly, true);
  assert.equal(f.meeting.status, "done"); assert.equal(f.providerCalls, 0);
  assert.equal(f.meeting.stage_info.media.pipUrl, payload.pipUrl);
});
test("worker callbacks reject foreign object keys and arbitrary media URLs", async () => {
  for (const pipUrl of ["r2:private/other/m1/pip.mp4", "https://untrusted.test/video.mp4"]) {
    const f = fixture(), res = response(); await ingest(request({ ...payload, pipUrl }), res);
    assert.equal(res.statusCode, 400); assert.equal(f.meeting.recording_url, undefined); assert.equal(f.providerCalls, 0);
  }
});
