import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { Readable } from "node:stream";

process.env.SUPABASE_URL = "https://db.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-only";
process.env.STRIPE_SECRET_KEY = "test-only";
process.env.STRIPE_WEBHOOK_SECRET = "webhook-test-only";
process.env.APP_ALLOWED_EMAILS = "owner@example.test";
process.env.APP_URL = "https://app.example.test";
process.env.BOT_INGEST_SECRET = "bot-test-only";
process.env.ORCH_SHARED_SECRET = "orch-test-only";
process.env.BOT_ORCHESTRATOR_URL = "https://orchestrator.test";

const { default: webhook, verify } = await import("../api/billing/webhook.js");
const { default: checkout } = await import("../api/billing/checkout.js");
const { default: portal } = await import("../api/billing/portal.js");
const { default: deleteAccount } = await import("../api/account/delete.js");
const { default: deleteMeeting } = await import("../api/meeting-delete.js");
const { default: cron } = await import("../api/cron/auto-join.js");
const { default: pending } = await import("../api/bot/pending.js");
const { default: mediaFinish } = await import("../api/media/finish.js");
const { default: botStatus } = await import("../api/bot/status.js");
const { recordingGate } = await import("../api/lib/plan.js");
const { normalizeMeetingUrl } = await import("../api/lib/meeting-url.js");
const { scheduleBot } = await import("../api/lib/schedule.js");
const { default: botConfig } = await import("../api/bot/config.js");
const { default: botLookup } = await import("../api/bot/lookup.js");

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
const user = { id: "u1", email: "owner@example.test", stripe_customer_id: "cus_test", stripe_subscription_id: "sub_current", plan: "pro" };
function response() {
  return { statusCode: 200, headers: {}, status(n) { this.statusCode = n; return this; }, json(data) { this.body = data; return this; }, setHeader(k, v) { this.headers[k] = v; }, end() { return this; } };
}
const req = (body = {}) => ({ method: "POST", url: "/", headers: { cookie: "om_session=test-session", host: "app.example.test", origin: "https://app.example.test" }, body });
function signed(event, timestamp = Math.floor(Date.now() / 1000)) {
  const raw = JSON.stringify(event);
  const signature = createHmac("sha256", process.env.STRIPE_WEBHOOK_SECRET).update(`${timestamp}.${raw}`).digest("hex");
  const request = Readable.from([raw]);
  Object.assign(request, { method: "POST", headers: { "stripe-signature": `t=${timestamp},v1=${signature}` } });
  return request;
}

test("Stripe rejects stale/future signatures and accepts a valid rotated v1", () => {
  const raw = "{}", now = 1000000, timestamp = now / 1000;
  const sig = (t) => createHmac("sha256", "s").update(`${t}.${raw}`).digest("hex");
  assert.equal(verify(raw, `t=${timestamp},v1=${"0".repeat(64)},v1=${sig(timestamp)}`, "s", now), true);
  assert.equal(verify(raw, `t=1,v1=${sig(1)}`, "s", now), false);
  assert.equal(verify(raw, `t=2000,v1=${sig(2000)}`, "s", now), false);
  assert.equal(verify(raw, `t=${timestamp},v1=invalid`, "s", now), false);
});

test("late deletion of an old Stripe subscription cannot downgrade a current one", async () => {
  const calls = [];
  globalThis.fetch = async (url, options = {}) => { calls.push([String(url), options]); return json([user]); };
  const res = response();
  await webhook(signed({ type: "customer.subscription.deleted", data: { object: { id: "sub_old", metadata: { userId: user.id, plan: "pro" } } } }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(calls.length, 1);
  assert.ok(calls.every(([, o]) => !o.method || o.method === "GET"));
});

test("out-of-order Stripe updates project current provider state instead of stale active snapshot", async () => {
  const patches = [];
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).startsWith("https://api.stripe.com/")) return json({ id: "sub_current", customer: "cus_test", status: "canceled", metadata: { userId: "u1", plan: "pro" } });
    if (options.method === "PATCH") { patches.push({ url: String(url), body: JSON.parse(options.body) }); return json(null); }
    return json([user]);
  };
  const res = response();
  await webhook(signed({ type: "customer.subscription.updated", data: { object: { id: "sub_current", status: "active", metadata: { userId: "u1", plan: "pro" } } } }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(patches[0].body.plan, "free");
  assert.equal(patches[0].body.stripe_subscription_id, null);
  assert.match(patches[0].url, /stripe_subscription_id=eq.sub_current/);
});

test("checkout sends existing subscribers to billing management without a second subscription", async () => {
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push([String(url), options]);
    if (String(url).includes("/sessions?token=")) return json([{ user_id: "u1" }]);
    if (String(url).includes("/app_users?")) return json([user]);
    if (String(url).includes("/subscriptions?")) return json({ data: [{ id: "sub_current", status: "active" }] });
    if (String(url).endsWith("billing_portal/sessions")) return json({ url: "https://billing.stripe.test/manage" });
    throw new Error("Unexpected outbound request: " + url);
  };
  const res = response();
  await checkout(req({ plan: "business", interval: "month" }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.manage, true);
  assert.ok(!calls.some(([u]) => u.endsWith("checkout/sessions")));
});

test("billing portal uses only the authenticated account's customer and canonical return URL", async () => {
  let form;
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).includes("/sessions?token=")) return json([{ user_id: "u1" }]);
    if (String(url).includes("/app_users?")) return json([user]);
    if (String(url).endsWith("billing_portal/sessions")) { form = new URLSearchParams(options.body); return json({ url: "https://billing.stripe.test/portal" }); }
    throw new Error("Unexpected outbound request: " + url);
  };
  const res = response();
  await portal(req({ customer: "cus_other", return_url: "https://attacker.test" }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(form.get("customer"), "cus_test");
  assert.equal(form.get("return_url"), "https://app.example.test/?billing=return");
});

test("account deletion keeps all data when subscription cancellation fails", async () => {
  const deletions = [];
  globalThis.fetch = async (url, options = {}) => {
    const address = String(url);
    if (address.includes("/sessions?token=")) return json([{ user_id: "u1" }]);
    if (address.includes("/app_users?")) return json([user]);
    if (address.includes("/meetings?")) return json([]);
    if (address.includes("/subscriptions?")) return json({ data: [{ id: "sub_current", status: "active", metadata: { userId: "u1" } }], has_more: false });
    if (address.endsWith("/subscriptions/sub_current")) {
      if (options.method === "DELETE") return json({ error: { message: "temporary provider failure" } }, 503);
      return json({ id: "sub_current", status: "active" });
    }
    if (options.method === "DELETE") deletions.push(address);
    throw new Error("Unexpected outbound request: " + address);
  };
  const res = response();
  await deleteAccount(req({ confirmEmail: user.email }), res);
  assert.equal(res.statusCode, 500);
  assert.deepEqual(deletions, []);
});

test("meeting deletion pauses when stopping the recorder is unconfirmed, including retry", async () => {
  const deletions = [];
  let stored = { id: "m1", status: "recording", capture_mode: "inhouse_bot", error: null };
  globalThis.fetch = async (url, options = {}) => {
    const address = String(url);
    if (address.includes("/sessions?token=")) return json([{ user_id: "u1" }]);
    if (address.includes("/app_users?")) return json([user]);
    if (address.startsWith("https://orchestrator.test")) return json({ ok: false });
    if (options.method === "DELETE") { deletions.push(address); return json(null); }
    if (address.includes("/meetings?")) {
      if (options.method === "PATCH") Object.assign(stored, JSON.parse(options.body));
      return json([stored]);
    }
    throw new Error("Unexpected outbound request: " + address);
  };
  for (let n = 0; n < 2; n++) {
    const res = response();
    await deleteMeeting(req({ meetingId: "m1" }), res);
    assert.equal(res.statusCode, 500);
  }
  assert.deepEqual(deletions, []);
});

test("cron rejects forged x-vercel-cron without touching the database", async () => {
  globalThis.fetch = async () => { throw new Error("No outbound request should occur"); };
  const res = response();
  await cron({ method: "GET", headers: { "x-vercel-cron": "1" }, url: "/api/cron/auto-join" }, res);
  assert.equal(res.statusCode, 401);
});

test("reconciliation preserves the Free recording cap and excludes exhausted accounts", async () => {
  globalThis.fetch = async (url, options = {}) => {
    const address = String(url);
    if (options.method === "PATCH") return json(null);
    if (address.includes("capture_mode=eq.inhouse_bot")) return json([
      { id: "m1", user_id: "u1", status: "scheduled", start_time: new Date().toISOString(), meeting_url: "https://meet.google.com/aaa-bbbb-ccc" },
      { id: "m2", user_id: "u2", status: "scheduled", start_time: new Date().toISOString(), meeting_url: "https://meet.google.com/ddd-eeee-fff" },
    ]);
    if (address.includes("notetaker_name")) return json([{ id: "u1" }, { id: "u2" }]);
    if (address.includes("select=id,email,plan")) return json([{ id: new URL(address).searchParams.get("id").slice(3), email: "free@example.com", plan: "free" }]);
    if (address.includes("select=duration_min")) return json([{ duration_min: address.includes("user_id=eq.u2") ? 300 : 0 }]);
    throw new Error("Unexpected outbound request: " + address);
  };
  const res = response();
  await pending({ headers: { authorization: "Bearer bot-test-only" } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.pending.map((m) => [m.meetingId, m.maxMeetingMin]), [["m1", 60]]);
});

test("upload ticket is bound to a meeting and expires; finish mints compatible tickets", async () => {
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).includes("/sessions?token=")) return json([{ user_id: "u1" }]);
    if (String(url).includes("/app_users?")) return json([user]);
    if (String(url).endsWith("/meetings")) return json([{ id: "meeting-1" }]);
    if (String(url).includes("/meetings?id=eq.meeting-1") && options.method === "PATCH") return json([]);
    throw new Error("Unexpected outbound request: " + url);
  };
  const res = response();
  await mediaFinish(req({ meetingCode: "aaa-bbbb-ccc", durationMin: 5 }), res);
  assert.equal(res.statusCode, 200);
  const [expires, signature] = res.body.pass.split(".");
  assert.equal(signature, createHmac("sha256", process.env.ORCH_SHARED_SECRET).update(`meeting-1:${expires}`).digest("hex"));
  assert.notEqual(signature, createHmac("sha256", process.env.ORCH_SHARED_SECRET).update(`meeting-2:${expires}`).digest("hex"));
  assert.ok(Number(expires) * 1000 > Date.now() && Number(expires) * 1000 < Date.now() + 16 * 60000);
});

test("recording reservations fail closed for missing users and unavailable plan/usage data", async () => {
  globalThis.fetch = async () => json([]);
  assert.equal((await recordingGate("missing")).unavailable, true);
  globalThis.fetch = async () => json({ error: "database offline" }, 503);
  let gate = await recordingGate("u1");
  assert.equal(gate.allow, false);
  assert.equal(gate.maxMeetingMin, 0);
  globalThis.fetch = async (url) => String(url).includes("select=id,email,plan") ? json([{ id: "u1", email: "free@example.com", plan: "free" }]) : json({ error: "usage offline" }, 503);
  gate = await recordingGate("u1");
  assert.equal(gate.allow, false);
  assert.equal(gate.unavailable, true);
  globalThis.fetch = async () => json([{ plan: "pro" }]);
  gate = await recordingGate("u1");
  assert.equal(gate.allow, true);
  assert.equal(gate.maxMeetingMin, 120); // Global maximum requested by the owner is two hours.
});

test("late bot heartbeats cannot reactivate a canceled meeting", async () => {
  globalThis.fetch = async (_url, options = {}) => {
    assert.notEqual(options.method, "PATCH");
    return json([{ id: "m1", status: "skipped" }]);
  };
  const res = response();
  await botStatus(req({ secret: "bot-test-only", meetingId: "m1", status: "recording" }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.skipped, "terminal meeting");
});

test("invalid meeting hosts cannot allocate a bot or access the database", async () => {
  globalThis.fetch = async () => { throw new Error("No outbound request should occur"); };
  for (const link of ["https://evil.example/?meet.google.com", "https://meet.google.com@evil.example/abc-defg-hij", "http://127.0.0.1/?meet.google.com"]) {
    assert.throws(() => normalizeMeetingUrl(link));
    const result = await scheduleBot("u1", { meetingUrl: link });
    assert.equal(result.status, 400);
  }
});

test("diagnostic endpoints do not accept shared secrets in query strings", async () => {
  globalThis.fetch = async () => { throw new Error("No outbound request should occur"); };
  for (const handler of [botConfig, botLookup]) {
    const res = response();
    await handler({ headers: {}, query: { secret: process.env.BOT_INGEST_SECRET, meetingId: "m1" } }, res);
    assert.equal(res.statusCode, 401);
  }
});
