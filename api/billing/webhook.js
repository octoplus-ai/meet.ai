// Stripe webhook: verifies the signature over the RAW body, then reflects the subscription state onto
// app_users.plan. bodyParser is disabled so we can hash the exact bytes Stripe signed.
import crypto from "node:crypto";
import { sb } from "../lib/supa.js";
import { stripe } from "../lib/stripe.js";

export const config = { api: { bodyParser: false } };

const enc = encodeURIComponent;
const VALID = new Set(["starter", "pro", "business"]);

async function rawBody(req) {
  const chunks = [];
  let bytes = 0;
  for await (const c of req) {
    const chunk = typeof c === "string" ? Buffer.from(c) : c;
    bytes += chunk.length;
    if (bytes > 1024 * 1024) throw new Error("body too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// Verify Stripe-Signature: sha256 HMAC of `${t}.${rawBody}` equals v1, constant-time.
export function verify(raw, sig, secret, now = Date.now()) {
  if (!sig || !secret) return false;
  const parts = String(sig).split(",").map((p) => p.trim().split("="));
  const timestamp = parts.find(([k]) => k === "t")?.[1];
  if (!/^\d+$/.test(timestamp || "") || Math.abs(now / 1000 - Number(timestamp)) > 300) return false;
  const expected = crypto.createHmac("sha256", secret).update(`${timestamp}.${raw}`).digest();
  // Stripe includes multiple v1 values during signing-secret rotation.
  return parts.some(([k, v]) => k === "v1" && /^[a-f0-9]{64}$/i.test(v || "") && crypto.timingSafeEqual(expected, Buffer.from(v, "hex")));
}

async function syncSubscription(uid, subscriptionId, { allowAttach = false } = {}) {
  if (!uid || !/^sub_[A-Za-z0-9]+$/.test(subscriptionId || "")) return;
  const users = await sb(`app_users?id=eq.${enc(uid)}&select=id,stripe_subscription_id,stripe_customer_id`);
  const user = users?.[0];
  if (!user) return;
  // A late event for an older subscription must never revoke/replace the current one.
  if (user.stripe_subscription_id && user.stripe_subscription_id !== subscriptionId) return;
  if (!user.stripe_subscription_id && !allowAttach) return;
  // Events are retryable and can arrive out of order. Project the CURRENT Stripe state,
  // not the event snapshot; duplicate deliveries become harmless without a new DB table.
  const sub = await stripe(`subscriptions/${enc(subscriptionId)}`, undefined, "GET");
  const customerId = typeof sub.customer === "string" ? sub.customer : sub.customer?.id;
  if (sub.metadata?.userId !== uid || !VALID.has(sub.metadata?.plan)) return;
  if (user.stripe_customer_id && user.stripe_customer_id !== customerId) return;
  const active = ["active", "trialing", "past_due"].includes(sub.status);
  const terminal = ["canceled", "incomplete_expired"].includes(sub.status);
  const guard = user.stripe_subscription_id ? `stripe_subscription_id=eq.${enc(subscriptionId)}` : "stripe_subscription_id=is.null";
  await sb(`app_users?id=eq.${enc(uid)}&${guard}`, { method: "PATCH", body: {
    plan: active ? sub.metadata.plan : "free",
    stripe_customer_id: customerId,
    stripe_subscription_id: terminal ? null : subscriptionId,
  } });
}

export default async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }

  let raw;
  try { raw = await rawBody(req); } catch (e) { res.status(400).json({ error: "no body" }); return; }
  if (!verify(raw, req.headers["stripe-signature"], process.env.STRIPE_WEBHOOK_SECRET)) {
    res.status(400).json({ error: "bad signature" }); return;
  }

  let event;
  try { event = JSON.parse(raw); } catch { res.status(400).json({ error: "bad json" }); return; }
  const obj = (event.data && event.data.object) || {};
  const md = obj.metadata || {};

  try {
    if (event.type === "checkout.session.completed") {
      const uid = obj.client_reference_id || md.userId;
      if (obj.mode === "subscription" && uid && VALID.has(md.plan)) await syncSubscription(uid, typeof obj.subscription === "string" ? obj.subscription : obj.subscription?.id, { allowAttach: true });
    } else if (["customer.subscription.updated", "customer.subscription.deleted"].includes(event.type)) {
      await syncSubscription(md.userId, obj.id);
    }
    res.status(200).json({ received: true });
  } catch (e) {
    console.error("[stripe webhook]", e && e.message);
    res.status(500).json({ error: "handler error" });
  }
}
