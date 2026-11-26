import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";

process.env.SUPABASE_URL = "https://db.internal.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
const { isInternalAccount, effectivePlanForUser } = await import("../api/lib/internal-plan.js");
const { getPlan, PLANS, planKey } = await import("../api/lib/plan.js");
const { currentUser } = await import("../api/lib/session.js");
const { consumeQuota } = await import("../api/lib/limits.js");
const originalFetch = globalThis.fetch;
const json = (value, status = 200) => new Response(JSON.stringify(value), { status });
let users, calls, failIdentity, wrongIdentity;

beforeEach(() => {
  process.env.APP_INTERNAL_EMAILS = " SANTIAGO@OCTOPLUSTEAM.COM , other-internal@example.com ";
  process.env.APP_ALLOWED_EMAILS = "free@example.com,paid@example.com";
  users = {
    internal: { id: "internal", email: "santiago@octoplusteam.com", plan: "free", usage: { "2026-10": { doc: 99 } } },
    free: { id: "free", email: "free@example.com", plan: "free", usage: {} },
    paid: { id: "paid", email: "paid@example.com", plan: "starter", usage: {} },
  };
  calls = []; failIdentity = false; wrongIdentity = false;
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(input), body = options.body ? JSON.parse(options.body) : null;
    assert.equal(url.hostname, "db.internal.test", "Only the mocked database is allowed");
    const table = url.pathname.split("/").at(-1);
    calls.push({ table, method: options.method || "GET", body, query: url.searchParams });
    if (table === "sessions") {
      assert.equal(options.method, "GET");
      const id = url.searchParams.get("token")?.slice(3);
      return json(users[id] ? [{ user_id: id }] : []);
    }
    if (table === "app_users") {
      assert.equal(options.method, "GET", "Effective plans must never update persisted billing data");
      if (failIdentity) return json({ message: "private database error" }, 500);
      const id = url.searchParams.get("id")?.slice(3);
      return json(wrongIdentity ? [users.internal] : users[id] ? [users[id]] : []);
    }
    if (table === "ai_reserve_quota") {
      assert.equal(options.method, "POST");
      const user = users[body.p_user_id];
      if (!user) return json({ ok: false, error: "not_authenticated" });
      const cap = body.p_caps[planKey(user.plan)];
      if (cap === 0) return json({ ok: false, error: "upgrade_required", used: 0, cap });
      return json({ ok: true, cap, used: 1, reservationId: body.p_reservation_id });
    }
    throw new Error("Unexpected mocked request");
  };
});
after(() => { globalThis.fetch = originalFetch; });

test("internal entitlement requires a stored ID and exact configured email, with no hardcoded fallback", () => {
  assert.equal(isInternalAccount(users.internal), true);
  assert.equal(isInternalAccount({ ...users.internal, email: "  SANTIAGO@OCTOPLUSTEAM.COM " }), true);
  for (const user of [null, {}, { email: users.internal.email }, { id: "", email: users.internal.email },
    { id: "x", email: `${users.internal.email}.attacker.test` }, { id: "x", email: "santiago+fake@octoplusteam.com" },
    { id: "x", email: { toString: () => users.internal.email } }, users.free, users.paid]) {
    assert.equal(isInternalAccount(user), false);
  }
  assert.equal(effectivePlanForUser(users.internal), "enterprise");
  assert.equal(effectivePlanForUser(users.free), "free");
  assert.equal(effectivePlanForUser(users.paid), "starter");
  assert.equal(users.internal.plan, "free");
  delete process.env.APP_INTERNAL_EMAILS;
  assert.equal(isInternalAccount(users.internal), false);
  assert.equal(effectivePlanForUser(users.internal), "free");
});

test("plan lookup and session projection isolate internal, Free and paid accounts without writes", async () => {
  const before = structuredClone(users);
  for (const [id, expected] of [["internal", "enterprise"], ["free", "free"], ["paid", "starter"]]) {
    assert.equal(await getPlan(id), expected);
    const account = await currentUser({ method: "GET", headers: { cookie: `om_session=${id}` }, body: { email: users.internal.email, plan: "enterprise" } });
    assert.equal(account.id, id);
    assert.equal(account.plan, expected);
    assert.notStrictEqual(account, users[id]);
    assert.deepEqual(account.usage, users[id].usage);
  }
  assert.deepEqual(users, before);
  assert.ok(calls.every((call) => call.method === "GET"));
  assert.equal(calls.filter((call) => call.query.get("select") === "id,email,plan").length, 3);
});

test("only the verified internal account receives enterprise caps while all accounts still reserve", async () => {
  const before = structuredClone(users);
  for (const [id, expectedOK, expectedCap] of [["internal", true, null], ["free", false, 0], ["paid", true, 15]]) {
    const reservation = await consumeQuota(id, "doc", `meeting-${id}`);
    assert.equal(reservation.ok, expectedOK);
    assert.equal(reservation.cap, expectedCap);
    assert.equal(reservation.charged, expectedOK);
    const call = calls.at(-1);
    assert.equal(call.table, "ai_reserve_quota");
    assert.equal(call.body.p_user_id, id);
    if (id === "internal") {
      assert.deepEqual(Object.keys(call.body.p_caps).sort(), [...Object.keys(PLANS), "internal", "unlimited"].sort());
      assert.ok(Object.values(call.body.p_caps).every((cap) => cap === null));
    } else {
      assert.equal(call.body.p_caps.free, 0);
      assert.equal(call.body.p_caps.starter, 15);
    }
  }
  assert.deepEqual(users, before);
});

test("missing internal configuration adds no identity lookup and Free remains blocked", async () => {
  delete process.env.APP_INTERNAL_EMAILS;
  const result = await consumeQuota("internal", "doc", "meeting-1");
  assert.equal(result.ok, false);
  assert.equal(result.error, "upgrade_required");
  assert.deepEqual(calls.map((call) => call.table), ["ai_reserve_quota"]);
});

test("a failed or mismatched internal identity lookup cannot grant unlimited access", async () => {
  failIdentity = true;
  await assert.rejects(() => consumeQuota("free", "doc", "meeting-1"), (error) => error.code === "limits_unavailable" && !error.message.includes("private database"));
  assert.equal(calls.some((call) => call.table === "ai_reserve_quota"), false);
  failIdentity = false; wrongIdentity = true;
  const result = await consumeQuota("free", "doc", "meeting-1");
  assert.equal(result.ok, false);
  assert.equal(result.error, "upgrade_required");
});
