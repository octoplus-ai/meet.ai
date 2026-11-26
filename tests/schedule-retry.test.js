import test, { after, afterEach } from "node:test";
import assert from "node:assert/strict";

process.env.SUPABASE_URL = "https://db.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-only";
process.env.BOT_ORCHESTRATOR_URL = "https://orchestrator.test";
process.env.APP_URL = "https://app.example.test";
process.env.BOT_INGEST_SECRET = "bot-test-only";
process.env.ORCH_SHARED_SECRET = "orch-test-only";

const originalFetch = globalThis.fetch;
const noNetwork = async () => { throw new Error("Unexpected outbound request"); };
globalThis.fetch = noNetwork;
afterEach(() => { globalThis.fetch = noNetwork; });
after(() => { globalThis.fetch = originalFetch; });
const { scheduleBot } = await import("../api/lib/schedule.js");

const NOW = Date.parse("2026-11-23T14:30:00Z");
const minute = 60000;
const iso = offset => new Date(NOW + offset * minute).toISOString();
const meetingUrl = "https://meet.google.com/aaa-bbbb-ccc";
const accessCodes = ["POLICY_BLOCKED", "AUTH_REQUIRED", "MEETING_DENIED"];
const timeoutCodes = ["NOT_ADMITTED_TIMEOUT", "REQUEST_TIMEOUT", "HARD_TIMEOUT"];
const json = data => new Response(JSON.stringify(data), { status: 200 });

async function scheduleExisting(error, { start = -20, join = start, synced = -13, status = "error", explicitRetry } = {}) {
  const meeting = {
    id: "m1", bot_id: "own_test", status, error, meeting_url: meetingUrl,
    start_time: iso(start), status_synced_at: iso(synced),
  };
  const calls = [], unexpected = [];
  globalThis.fetch = async (address, options = {}) => {
    const url = new URL(String(address));
    const method = options.method || "GET";
    calls.push({ method, url: url.href, body: options.body ? JSON.parse(options.body) : null });
    if (url.origin === "https://db.test") {
      if (method === "GET" && url.pathname === "/rest/v1/meetings"
        && url.searchParams.get("calendar_event_id") === "eq.event1") return json([meeting]);
      if (method === "GET" && url.pathname === "/rest/v1/app_users"
        && url.searchParams.get("id") === "eq.u1") return json([{ id: "u1", plan: "pro" }]);
      if (method === "PATCH" && url.pathname === "/rest/v1/meetings"
        && url.searchParams.get("id") === "eq.m1") return json([]);
    }
    if (method === "POST" && url.href === "https://orchestrator.test/bots") return json({ id: "job1" });
    unexpected.push(`${method} ${url.href}`);
    throw new Error("Unexpected outbound request: " + url.href);
  };
  const result = await scheduleBot("u1", { meetingUrl, joinAt: iso(join), calendarEventId: "event1", explicitRetry });
  assert.deepEqual(unexpected, [], "all requests must be handled by the closed fixture");
  return { result, calls, writes: calls.filter(call => call.method !== "GET") };
}

test("automatic access-denial retries never re-arm cooled, future, or rescheduled meetings", async t => {
  t.mock.method(Date, "now", () => NOW);
  const scenarios = [
    { name: "cooled ongoing event", start: -20, synced: -13 },
    { name: "future event", start: 10, synced: -1 },
    { name: "rescheduled ongoing event", start: -25, join: -15, synced: -1 },
  ];
  for (const code of accessCodes) {
    for (const error of [code, `  ${code.toLowerCase()}: access refused  `, `Error: ${code}: access refused`]) {
      for (const scenario of scenarios) {
        const { result, calls, writes } = await scheduleExisting(error, scenario);
        assert.equal(result.already, true, `${error}: ${scenario.name}`);
        assert.equal(result.meeting.error, error);
        assert.deepEqual(writes, [], "an access denial must not update the meeting or start a worker");
        assert.equal(calls.length, 1, "only the existing meeting lookup is needed");
      }
    }
  }
});

test("explicit user retries preserve access-error retry windows and cooldown", async t => {
  t.mock.method(Date, "now", () => NOW);
  for (const error of accessCodes) {
    for (const scenario of [{}, { start: 10, synced: -1 }, { start: -25, join: -15, synced: -1 }]) {
      const { result, writes } = await scheduleExisting(error, { ...scenario, explicitRetry: true });
      assert.equal(result.rearmed, true, error);
      assert.deepEqual(writes.map(call => call.method), ["PATCH", "POST"]);
    }
    for (const scenario of [{ synced: -11 }, { start: -70, synced: -13 }]) {
      const { result, writes } = await scheduleExisting(error, { ...scenario, explicitRetry: true });
      assert.equal(result.already, true, "manual retry must retain cooldown and the existing meeting window");
      assert.deepEqual(writes, []);
    }
  }
});

test("truthy values other than boolean true cannot bypass automatic retry protection", async t => {
  t.mock.method(Date, "now", () => NOW);
  for (const error of accessCodes) {
    for (const explicitRetry of ["true", 1]) {
      const { result, writes } = await scheduleExisting(error, { explicitRetry });
      assert.equal(result.already, true);
      assert.deepEqual(writes, []);
    }
  }
});

test("admission timeouts still re-arm after cooldown and remain idle before it", async t => {
  t.mock.method(Date, "now", () => NOW);
  for (const code of timeoutCodes) {
    for (const error of [code, `${code}: diagnostic mentioned POLICY_BLOCKED`]) {
      const recent = await scheduleExisting(error, { synced: -11 });
      assert.equal(recent.result.already, true);
      assert.deepEqual(recent.writes, []);

      const cooled = await scheduleExisting(error);
      assert.equal(cooled.result.rearmed, true, error);
      assert.deepEqual(cooled.writes.map(call => call.method), ["PATCH", "POST"]);
      assert.equal(cooled.writes[0].body.status, "joining");
      assert.equal(cooled.writes[0].body.error, null);
      assert.equal(cooled.writes[1].body.meetingId, "m1");
      assert.equal(cooled.writes[1].body.maxMeetingMin, 120);
    }
  }
});

test("incidental access-code substrings do not change other errors' retry behavior", async t => {
  t.mock.method(Date, "now", () => NOW);
  for (const code of accessCodes) {
    for (const error of [`OTHER_ERROR: ${code}`, `NOT_${code}`, `${code}_OTHER`, `${code}-OTHER`]) {
      const { result, writes } = await scheduleExisting(error);
      assert.equal(result.rearmed, true, error);
      assert.deepEqual(writes.map(call => call.method), ["PATCH", "POST"]);
    }
  }
});

test("scheduled and joining reschedules keep their existing behavior", async t => {
  t.mock.method(Date, "now", () => NOW);
  for (const status of ["scheduled", "joining"]) {
    const { result, writes } = await scheduleExisting("POLICY_BLOCKED", { status, start: 5, join: 15, synced: -1 });
    assert.equal(result.rearmed, true, status);
    assert.deepEqual(writes.map(call => call.method), ["PATCH", "POST"]);
    assert.equal(writes[0].body.status, "scheduled");
    assert.equal(writes[1].body.joinAt, iso(15));
  }
});
