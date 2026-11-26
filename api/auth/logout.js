// Clears the session cookie and deletes the session row.
import { sb } from "../lib/supa.js";
import { parseCookies, isSameOriginRequest, sessionUserId } from "../lib/session.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  if (!isSameOriginRequest(req)) return res.status(403).json({ error: "invalid origin" });
  res.setHeader("Cache-Control", "no-store");
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const t = parseCookies(req).om_session;
    if (body.all === true) {
      const uid = await sessionUserId(req);
      if (!uid) return res.status(401).json({ error: "not authenticated" });
      await sb(`sessions?user_id=eq.${encodeURIComponent(uid)}`, { method: "DELETE" });
    } else if (t) await sb(`sessions?token=eq.${encodeURIComponent(t)}`, { method: "DELETE" });
  } catch (e) {
    return res.status(503).json({ error: "Could not revoke the session. Please retry." });
  }
  res.setHeader("Set-Cookie", "om_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0");
  res.status(200).json({ ok: true });
}
