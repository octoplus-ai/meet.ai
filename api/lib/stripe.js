// Minimal raw Stripe API helper (form-encoded POST, no SDK dependency). Uses STRIPE_SECRET_KEY,
// which lives only in the Vercel environment, never in the client.

// Flatten a nested object into Stripe's bracket form-encoding: a[b][c]=v, line_items[0][price_data]=v.
function encodeForm(obj, prefix, out) {
  out = out || [];
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === "object") encodeForm(v, key, out);
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(v)}`);
  }
  return out;
}

export async function stripe(path, body, method = "POST", { idempotencyKey } = {}) {
  const KEY = process.env.STRIPE_SECRET_KEY;
  if (!KEY) throw new Error("STRIPE_SECRET_KEY not set");
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/x-www-form-urlencoded", ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}) },
    body: body ? encodeForm(body).join("&") : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(`Stripe ${res.status}: ${(data && data.error && data.error.message) || "request failed"}`);
    error.status = res.status;
    error.code = data?.error?.code;
    throw error;
  }
  return data;
}

export function billingOrigin() {
  const url = new URL(process.env.APP_URL || "https://meet.octoplusteam.com");
  if (url.protocol !== "https:") throw new Error("APP_URL must use HTTPS for billing");
  return url.origin;
}

export async function cancelSubscription(subscriptionId) {
  if (!subscriptionId) return;
  if (!/^sub_[A-Za-z0-9]+$/.test(subscriptionId)) throw new Error("Invalid subscription reference");
  const sub = await stripe(`subscriptions/${encodeURIComponent(subscriptionId)}`, undefined, "GET");
  if (sub.status === "canceled" || sub.status === "incomplete_expired") return;
  const canceled = await stripe(`subscriptions/${encodeURIComponent(subscriptionId)}`, undefined, "DELETE");
  if (canceled.status !== "canceled") throw new Error("Subscription cancellation was not confirmed");
}

export async function cancelUserSubscriptions(user) {
  const ids = new Set(user.stripe_subscription_id ? [user.stripe_subscription_id] : []);
  if (user.stripe_customer_id) {
    let after = "";
    do {
      const page = await stripe(`subscriptions?customer=${encodeURIComponent(user.stripe_customer_id)}&status=all&limit=100${after ? `&starting_after=${encodeURIComponent(after)}` : ""}`, undefined, "GET");
      for (const sub of page.data || []) {
        if (sub.metadata?.userId === user.id && !["canceled", "incomplete_expired"].includes(sub.status)) ids.add(sub.id);
      }
      after = page.has_more ? page.data?.at(-1)?.id : "";
    } while (after);
  }
  for (const id of ids) await cancelSubscription(id);
}
