// Subscription-to-AI entitlement regressions; Stripe/Supabase are mocked, no purchases or mail.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { Readable } from "node:stream";

process.env.SUPABASE_URL = "https://db.billing.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service";
process.env.STRIPE_SECRET_KEY = "test-stripe";
process.env.STRIPE_WEBHOOK_SECRET = "test-webhook";
const { default: webhook } = await import("../api/billing/webhook.js");
const originalFetch = globalThis.fetch;
after(() => { globalThis.fetch = originalFetch; });
let state;
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
const res = () => ({ statusCode: 200, status(n) { this.statusCode = n; return this; }, json(value) { this.body = value; return this; } });
function signed(value) {
  const raw = typeof value === "string" ? value : JSON.stringify(value), t = Math.floor(Date.now() / 1000);
  return Object.assign(Readable.from([raw]), { method: "POST", headers: { "stripe-signature": `t=${t},v1=${createHmac("sha256", process.env.STRIPE_WEBHOOK_SECRET).update(`${t}.${raw}`).digest("hex")}` } });
}
const event = (type = "customer.subscription.updated", overrides = {}) => ({ type, data: { object: { id: "sub_current", metadata: { userId: "owner", plan: "pro" }, ...overrides } } });
beforeEach(() => {
  state = {
    user: { id: "owner", stripe_customer_id: "cus_owner", stripe_subscription_id: "sub_current", plan: "pro", usage: { "2026-10": { doc: 3 } } },
    subscription: { id: "sub_current", customer: "cus_owner", status: "active", metadata: { userId: "owner", plan: "pro" } }, calls: [], patches: [],
  };
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(input); state.calls.push({ host: url.hostname, method: options.method || "GET" });
    if (url.hostname === "api.stripe.com") { assert.equal(options.method, "GET"); return json(state.subscription); }
    assert.equal(url.hostname, "db.billing.test");
    if (options.method === "PATCH") {
      const patch = JSON.parse(options.body); state.patches.push(patch);
      Object.assign(state.user, patch); return json(null);
    }
    assert.equal(options.method, "GET"); return json([{ ...state.user }]);
  };
});

test("invalid signatures, oversized bodies and malformed signed JSON never modify entitlements", async () => {
  const requests = [Object.assign(Readable.from(["{}"]), { method: "POST", headers: {} }), signed("invalid JSON"), signed("x".repeat(1024 * 1024 + 1))];
  for (const request of requests) { const response = res(); await webhook(request, response); assert.equal(response.statusCode, 400); }
  assert.deepEqual(state.calls, []);
});

test("subscription metadata or customer mismatch cannot grant a paid AI plan", async () => {
  for (const subscription of [
    { ...state.subscription, customer: "cus_other" },
    { ...state.subscription, metadata: { userId: "other", plan: "business" } },
    { ...state.subscription, metadata: { userId: "owner", plan: "enterprise" } },
  ]) {
    state.subscription = subscription;
    const response = res(); await webhook(signed(event()), response);
    assert.equal(response.statusCode, 200);
  }
  assert.deepEqual(state.patches, []);
});

test("duplicate active events preserve monthly AI usage and never reset it or charge Stripe", async () => {
  for (let i = 0; i < 2; i++) { const response = res(); await webhook(signed(event()), response); assert.equal(response.statusCode, 200); }
  assert.equal(state.user.plan, "pro");
  assert.deepEqual(state.user.usage, { "2026-10": { doc: 3 } });
  assert.ok(state.patches.every((p) => !Object.hasOwn(p, "usage")));
  assert.ok(state.calls.filter((c) => c.host === "api.stripe.com").every((c) => c.method === "GET"));
});

test("cancellation makes future AI entitlement free; stale event retries cannot reactivate it", async () => {
  state.subscription.status = "canceled";
  for (const type of ["customer.subscription.deleted", "customer.subscription.updated"]) {
    const response = res(); await webhook(signed(event(type)), response); assert.equal(response.statusCode, 200);
  }
  assert.equal(state.user.plan, "free"); assert.equal(state.user.stripe_subscription_id, null);
  assert.equal(state.patches.length, 1);
  assert.deepEqual(state.user.usage, { "2026-10": { doc: 3 } });
});

test("checkout completion projects the current subscription rather than trusting its plan snapshot", async () => {
  state.user.stripe_subscription_id = null;
  state.subscription.metadata.plan = "starter";
  const response = res();
  await webhook(signed(event("checkout.session.completed", { mode: "subscription", client_reference_id: "owner", subscription: "sub_current", metadata: { userId: "owner", plan: "business" } })), response);
  assert.equal(response.statusCode, 200); assert.equal(state.user.plan, "starter");
});
