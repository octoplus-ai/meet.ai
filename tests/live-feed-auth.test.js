// /api/live/feed auth: the web app uses the session cookie (POST must be same-origin JSON); the Chrome
// extension's coach panel inside Google Meet uses the same session token as a Bearer header.
import test from "node:test";
import assert from "node:assert/strict";

process.env.SUPABASE_URL = "https://db.example.test";
process.env.APP_URL = "https://app.example.test";
const MID = "11111111-2222-3333-4444-555555555555";
const TOKEN = "tok-fixture";
const patches = [];
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  const path = decodeURIComponent(url.pathname.replace("/rest/v1/", "") + url.search);
  const json = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });
  if (path.startsWith("sessions?")) return json(path.includes(`token=eq.${TOKEN}`) ? [{ user_id: "u1" }] : []);
  if (path.startsWith("app_users?")) return json([{ id: "u1", email: "a@b.test", plan: "pro", addons: ["live_coach"] }]);
  if (path.startsWith("meetings?")) return json(path.includes("user_id=eq.u1") ? [{ id: MID }] : []);
  if (path.startsWith("live_sessions?")) return json([{ status: "active", summary: "So far", started_at: null, updated_at: null }]);
  if (path.startsWith("live_segments?")) return json([{ seq: 0, speaker: "Ana", text: "hola", t_ms: 0 }]);
  if (path.startsWith("live_insights?id=eq.7&select")) return json([{ id: 7, meeting_id: MID }]);
  if (path.startsWith("live_insights?id=eq.7") && init.method === "PATCH") { patches.push(JSON.parse(init.body)); return json(null); }
  if (path.startsWith("live_insights?")) return json([{ id: 7, kind: "question", priority: 1, title: "Ask about budget" }]);
  throw new Error("unexpected " + path);
};
const { default: handler } = await import("../api/live/feed.js");

function call({ method = "GET", headers = {}, query = {}, body } = {}) {
  return new Promise((resolve) => {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { resolve({ status: this.code, body: b, headers: this.headers }); } };
    handler({ method, headers: { host: "app.example.test", ...headers }, query, body }, res);
  });
}

test("the extension reads the feed with a Bearer session token", async () => {
  const r = await call({ headers: { authorization: `Bearer ${TOKEN}` }, query: { meetingId: MID, afterSeq: "-1", afterId: "0" } });
  assert.equal(r.status, 200);
  assert.equal(r.body.entitled, true);
  assert.equal(r.body.insights[0].title, "Ask about budget");
  assert.equal(r.headers["Cache-Control"], "no-store");
});

test("a wrong token or none is rejected; the cookie still works", async () => {
  assert.equal((await call({ headers: { authorization: "Bearer nope" }, query: { meetingId: MID } })).status, 401);
  assert.equal((await call({ query: { meetingId: MID } })).status, 401);
  assert.equal((await call({ headers: { cookie: `om_session=${TOKEN}` }, query: { meetingId: MID } })).status, 200);
});

test("feedback: Bearer skips the origin check, a cookie POST must still be same-origin JSON", async () => {
  const body = { insightId: 7, feedback: "up" };
  assert.equal((await call({ method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", origin: "chrome-extension://abc" }, body })).status, 200);
  assert.deepEqual(patches.pop(), { feedback: "up" });
  assert.equal((await call({ method: "POST", headers: { cookie: `om_session=${TOKEN}`, "content-type": "application/json", origin: "https://evil.example" }, body })).status, 403);
  assert.equal((await call({ method: "POST", headers: { cookie: `om_session=${TOKEN}`, "content-type": "application/json", origin: "https://app.example.test" }, body })).status, 200);
});
