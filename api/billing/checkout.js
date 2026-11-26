// Create a Stripe Checkout Session for a subscription. Session-required. Prices are defined inline
// (price_data) so no pre-created Stripe Products/Prices are needed - just STRIPE_SECRET_KEY in Vercel.
// Amounts in cents: monthly = the /mo price; annual = the full /yr price (12x the discounted /mo rate).
import { stripe, billingOrigin } from "../lib/stripe.js";
import { currentUser } from "../lib/session.js";
import { sb } from "../lib/supa.js";

export const config = { maxDuration: 30 };

const PLANS = {
  starter:  { name: "OctoMeet Starter",  month: 2900, year: 27600 },  // $29/mo  ·  $23/mo billed yearly ($276)
  pro:      { name: "OctoMeet Pro",      month: 4900, year: 46800 },  // $49/mo  ·  $39/mo billed yearly ($468)
  business: { name: "OctoMeet Business", month: 9900, year: 94800 },  // $99/mo  ·  $79/mo billed yearly ($948)
};

export default async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  const user = await currentUser(req).catch(() => null);
  if (!user) { res.status(401).json({ error: "not authorized" }); return; }

  let body;
  try { body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {}); }
  catch { return res.status(400).json({ error: "bad json" }); }
  const plan = PLANS[body.plan];
  const interval = body.interval || "year";
  // Seats require an organization/invitation lifecycle; this app currently licenses one account.
  if (body.seats != null && Number(body.seats) !== 1) return res.status(400).json({ error: "Only individual subscriptions are currently supported" });
  const qty = 1;
  if (!plan) { res.status(400).json({ error: "bad plan" }); return; }
  if (!["month", "year"].includes(interval)) return res.status(400).json({ error: "bad interval" });

  try {
    const origin = billingOrigin();
    let customerId = user.stripe_customer_id;
    if (!customerId) {
      const customer = await stripe("customers", { email: user.email, metadata: { userId: user.id } }, "POST", { idempotencyKey: `customer:${user.id}` });
      customerId = customer.id;
      await sb(`app_users?id=eq.${encodeURIComponent(user.id)}`, { method: "PATCH", body: { stripe_customer_id: customerId } });
    }
    // Existing customers manage/cancel their subscription in Stripe; never sell a second one.
    const subscriptions = await stripe(`subscriptions?customer=${encodeURIComponent(customerId)}&status=all&limit=100`, undefined, "GET");
    if ((subscriptions.data || []).some((s) => !["canceled", "incomplete_expired"].includes(s.status))) {
      const portal = await stripe("billing_portal/sessions", { customer: customerId, return_url: origin + "/?billing=return" });
      return res.status(200).json({ url: portal.url, manage: true });
    }
    // Expired/canceled references cannot block the next checkout's webhook association.
    if (user.stripe_subscription_id) await sb(`app_users?id=eq.${encodeURIComponent(user.id)}`, { method: "PATCH", body: { stripe_subscription_id: null, plan: "free" } });
    const open = await stripe(`checkout/sessions?customer=${encodeURIComponent(customerId)}&status=open&limit=100`, undefined, "GET");
    const pending = (open.data || []).find((s) => s.mode === "subscription" && s.client_reference_id === user.id && s.url);
    if (pending) return res.status(200).json({ url: pending.url });
    const session = await stripe("checkout/sessions", {
      mode: "subscription",
      customer: customerId,
      client_reference_id: user.id,
      allow_promotion_codes: "true",
      success_url: `${origin}/?billing=success`,
      cancel_url: `${origin}/?billing=cancel`,
      line_items: [{
        quantity: qty,
        price_data: {
          currency: "usd",
          unit_amount: plan[interval],
          recurring: { interval },
          product_data: { name: `${plan.name}${qty > 1 ? ` (${qty} seats)` : ""}` },
        },
      }],
      subscription_data: { metadata: { userId: user.id, plan: body.plan, interval } },
      metadata: { userId: user.id, plan: body.plan, interval },
    }, "POST", { idempotencyKey: `checkout:${user.id}:${Math.floor(Date.now() / 1800000)}` });
    res.status(200).json({ url: session.url });
  } catch (e) {
    console.error("[checkout]", e && e.message);
    res.status(502).json({ error: "Billing is temporarily unavailable. Please try again." });
  }
}
