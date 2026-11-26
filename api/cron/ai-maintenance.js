import { timingSafeEqual } from "node:crypto";
import { limitRpc } from "../lib/ai-budget.js";
export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") return res.status(405).json({ error: "method_not_allowed" });
  const secret = process.env.CRON_SECRET;
  const token = /^Bearer (.+)$/.exec(req.headers?.authorization || "")?.[1] || "";
  if (!secret || Buffer.byteLength(secret) !== Buffer.byteLength(token) || !timingSafeEqual(Buffer.from(secret), Buffer.from(token))) return res.status(401).json({ error: "not_authorized" });
  try { return res.status(200).json(await limitRpc("ai_limits_maintenance", {})); }
  catch { return res.status(503).json({ error: "limits_unavailable" }); }
}
