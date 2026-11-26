import { currentUser } from "../lib/session.js";
import { stripe, billingOrigin } from "../lib/stripe.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  const user = await currentUser(req).catch(() => null);
  if (!user) return res.status(401).json({ error: "not authorized" });
  if (!user.stripe_customer_id) return res.status(404).json({ error: "no_subscription" });
  try {
    const session = await stripe("billing_portal/sessions", {
      customer: user.stripe_customer_id,
      return_url: billingOrigin() + "/?billing=return",
    });
    return res.status(200).json({ url: session.url });
  } catch (error) {
    console.error("[billing portal]", error && error.message);
    return res.status(502).json({ error: "Billing is temporarily unavailable. Please try again." });
  }
}
