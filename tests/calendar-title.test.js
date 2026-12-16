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

const { titlePatch, refreshTitleFromCalendar, syncRecentCalendarTitles, calendarTitleOf } = await import("../api/lib/calendar-title.js");
const { scheduleBot } = await import("../api/lib/schedule.js");

const json = (data) => new Response(JSON.stringify(data), { status: 200 });
const future = new Date(Date.now() + 3600000).toISOString();

test("titlePatch: calendar renames win, manual renames survive an unchanged calendar", () => {
  const cases = [
    // [name, row, calendar title, expected patch]
    ["created untitled, named later", { title: "(no title)", calendar_title: "(no title)", status: "done" }, "Octoplus AI", { title: "Octoplus AI", calendar_title: "Octoplus AI" }],
    ["calendar unchanged", { title: "Octoplus AI", calendar_title: "Octoplus AI", status: "done" }, "Octoplus AI", null],
    ["manual app rename kept while calendar unchanged", { title: "Kickoff EADIC", calendar_title: "Octoplus AI", status: "done" }, "Octoplus AI", null],
    ["calendar renamed after a manual rename: latest edit wins", { title: "Kickoff EADIC", calendar_title: "Octoplus AI", status: "done" }, "EADIC x Octoplus", { title: "EADIC x Octoplus", calendar_title: "EADIC x Octoplus" }],
    ["legacy row with placeholder adopts", { title: "(no title)", calendar_title: null, status: "done" }, "Octoplus AI", { title: "Octoplus AI", calendar_title: "Octoplus AI" }],
    ["legacy upcoming row adopts", { title: "Old", calendar_title: null, status: "scheduled" }, "New", { title: "New", calendar_title: "New" }],
    ["legacy finished row with a real title only starts tracking", { title: "My rename", calendar_title: null, status: "done" }, "Calendar name", { calendar_title: "Calendar name" }],
    ["never downgrade a real title to the placeholder", { title: "Octoplus AI", calendar_title: "Octoplus AI", status: "done" }, "", { calendar_title: "(no title)" }],
    ["placeholder already remembered", { title: "Octoplus AI", calendar_title: "(no title)", status: "done" }, "", null],
    ["whitespace-only difference is not a rename", { title: "PureAxis - Octoplus ", calendar_title: null, status: "scheduled" }, "PureAxis - Octoplus ", { calendar_title: "PureAxis - Octoplus" }],
    ["non-string calendar title is ignored", { title: "X", calendar_title: "X", status: "done" }, undefined, null],
  ];
  for (const [name, row, cal, expected] of cases) assert.deepEqual(titlePatch(row, cal), expected, name);
  assert.equal(calendarTitleOf("  "), "(no title)");
  assert.equal(calendarTitleOf("x".repeat(300)).length, 200);
});

function fixture({ meetings = [], events = {}, updated = [] }) {
  const calls = [], unexpected = [];
  globalThis.fetch = async (address, options = {}) => {
    const url = new URL(String(address));
    const method = options.method || "GET";
    const body = options.body && typeof options.body === "string" ? JSON.parse(options.body) : null;
    calls.push({ method, url, body });
    if (url.origin === "https://db.test") {
      if (url.pathname === "/rest/v1/oauth_tokens" && method === "GET") return json([{ access_token: "tok", expiry: future }]);
      // capture mode lookup (api/lib/capture-mode.js): a person without a company and no choice = hybrid
      if (url.pathname === "/rest/v1/app_users" && method === "GET" && url.searchParams.get("select") === "id,org_id,policy") return json([]);
      if (url.pathname === "/rest/v1/meetings" && method === "GET") {
        const byEvent = url.searchParams.get("calendar_event_id") || "";
        if (byEvent.startsWith("eq.")) return json(meetings.filter((m) => m.calendar_event_id === byEvent.slice(3)));
        if (byEvent.startsWith("in.(")) {
          const ids = byEvent.slice(4, -1).split(",").map((s) => decodeURIComponent(s).replace(/"/g, ""));
          return json(meetings.filter((m) => ids.includes(m.calendar_event_id)));
        }
      }
      if (url.pathname === "/rest/v1/meetings" && method === "PATCH") {
        const id = url.searchParams.get("id").slice(3);
        const row = meetings.find((m) => m.id === id);
        if (row) Object.assign(row, body);
        return json([]);
      }
    }
    if (url.origin === "https://www.googleapis.com" && method === "GET") {
      const m = url.pathname.match(/\/calendars\/primary\/events\/([^/]+)$/);
      if (m && events[decodeURIComponent(m[1])]) return json(events[decodeURIComponent(m[1])]);
      if (url.pathname.endsWith("/calendars/primary/events") && url.searchParams.get("updatedMin")) return json({ items: updated });
    }
    unexpected.push(`${method} ${url.href}`);
    throw new Error("Unexpected outbound request: " + url.href);
  };
  return { calls, unexpected, patches: () => calls.filter((c) => c.method === "PATCH" && c.url.pathname === "/rest/v1/meetings") };
}

test("calendar sweep: an untitled meeting renamed in Google Calendar gets the new title", async () => {
  const row = { id: "m1", user_id: "u1", bot_id: "own_x", status: "scheduled", start_time: future, status_synced_at: new Date().toISOString(),
    meeting_url: "https://meet.google.com/jfg-ggdq-cwq", error: null, title: "(no title)", calendar_title: "(no title)", calendar_event_id: "ev1" };
  const fx = fixture({ meetings: [row] });
  const r = await scheduleBot("u1", { meetingUrl: row.meeting_url, title: "Octoplus AI", calendarTitle: "Octoplus AI", joinAt: future, calendarEventId: "ev1" });
  assert.deepEqual(fx.unexpected, []);
  assert.equal(r.already, true, "still just 'already armed' - no re-arm, no orchestrator call");
  assert.equal(row.title, "Octoplus AI");
  assert.equal(row.calendar_title, "Octoplus AI");
  assert.equal(fx.calls.filter((c) => c.url.origin === "https://orchestrator.test").length, 0);
  // Next sweep with the same calendar title: no further writes.
  const fx2 = fixture({ meetings: [row] });
  await scheduleBot("u1", { meetingUrl: row.meeting_url, title: "Octoplus AI", calendarTitle: "Octoplus AI", joinAt: future, calendarEventId: "ev1" });
  assert.equal(fx2.patches().length, 0);
});

test("callers without calendarTitle (manual retries) never touch the title", async () => {
  const row = { id: "m1", user_id: "u1", bot_id: "own_x", status: "scheduled", start_time: future, status_synced_at: new Date().toISOString(),
    meeting_url: "https://meet.google.com/jfg-ggdq-cwq", error: null, title: "My rename", calendar_title: "Octoplus AI", calendar_event_id: "ev1" };
  const fx = fixture({ meetings: [row] });
  await scheduleBot("u1", { meetingUrl: row.meeting_url, title: "Meeting", joinAt: future, calendarEventId: "ev1" });
  assert.equal(fx.patches().length, 0);
  assert.equal(row.title, "My rename");
});

test("report time: the event (already past its scheduled end) is read by id and the title refreshed", async () => {
  const meeting = { id: "m2", user_id: "u1", status: "recording", title: "(no title)", calendar_title: "(no title)", calendar_event_id: "51b5osec1s9rvp02mg6u1t5hkr" };
  const fx = fixture({ meetings: [meeting], events: { "51b5osec1s9rvp02mg6u1t5hkr": { id: "51b5osec1s9rvp02mg6u1t5hkr", summary: "Octoplus AI", status: "confirmed" } } });
  assert.equal(await refreshTitleFromCalendar(meeting), "Octoplus AI");
  assert.deepEqual(fx.unexpected, []);
  assert.deepEqual(fx.patches()[0].body, { title: "Octoplus AI", calendar_title: "Octoplus AI" });
});

test("report time: Google unavailable or event cancelled keeps the stored title, never throws", async () => {
  const meeting = { id: "m3", user_id: "u1", status: "recording", title: "Weekly", calendar_title: "Weekly", calendar_event_id: "evX" };
  fixture({ meetings: [meeting], events: { evX: { id: "evX", status: "cancelled" } } });
  assert.equal(await refreshTitleFromCalendar(meeting), "Weekly");
  globalThis.fetch = async () => { throw new Error("network down"); };
  assert.equal(await refreshTitleFromCalendar(meeting), "Weekly");
  assert.equal(await refreshTitleFromCalendar({ ...meeting, calendar_event_id: "evX#1790000000000" }), "Weekly", "archived re-used event ids are skipped");
});

test("calendar push: titles edited after the meeting reach finished reports", async () => {
  const rows = [
    { id: "a", user_id: "u1", status: "done", title: "(no title)", calendar_title: "(no title)", calendar_event_id: "e1" },
    { id: "b", user_id: "u1", status: "done", title: "Manual", calendar_title: "Same", calendar_event_id: "e2" },
  ];
  const fx = fixture({ meetings: rows, updated: [
    { id: "e1", summary: "Octoplus AI", status: "confirmed" },
    { id: "e2", summary: "Same", status: "confirmed" },
    { id: "e3", status: "cancelled" },
  ] });
  const r = await syncRecentCalendarTitles("u1", { sinceMs: Date.now() - 3600000 });
  assert.deepEqual(fx.unexpected, []);
  assert.equal(r.updated, 1);
  assert.equal(rows[0].title, "Octoplus AI");
  assert.equal(rows[1].title, "Manual", "unchanged calendar title keeps the manual rename");
  const listCall = fx.calls.find((c) => c.url.searchParams.get("updatedMin"));
  assert.ok(listCall, "uses an updatedMin query (one Calendar call per push)");
});
