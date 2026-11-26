// Email-OTP gate for restricted shared reports. The per-person token says WHICH report +
// WHICH email is expected; the OTP proves the visitor controls that email. On success we set
// a short-lived cookie so they don't re-verify each refresh. Code is emailed from the owner's
// Gmail (no app password needed). This is the Read.ai "Restricted access" behaviour.
import { sb } from "./lib/supa.js";
import { resolveShareToken } from "./lib/share.js";
import { getValidToken } from "./lib/google.js";
import { sendViaGmail, getBotSender } from "./lib/email.js";
import { issueShareCookie, isSameOriginRequest } from "./lib/session.js";
import { randomInt } from "node:crypto";

const enc = encodeURIComponent;
const maskEmail = (e) => { const [u, d] = String(e).split("@"); return (u ? u[0] + "•••" : "•••") + "@" + (d || ""); };

export default async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  res.setHeader("Cache-Control", "no-store");
  if (!isSameOriginRequest(req)) return res.status(403).json({ error: "invalid origin" });
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const { token, action } = body;
    if (!token) return res.status(400).json({ error: "no token" });
    const r = await resolveShareToken(token);
    if (!r || !r.email) return res.status(404).json({ error: "invalid link" });
    const email = String(r.email).toLowerCase();
    // Restricted access is STRICT: only the email owner gets in, via the OTP code below.
    // (No magic-link auto-grant - a leaked/forwarded link must still pass the email code.)

    if (action === "request") {
      const recent = await sb(`share_otps?token=eq.${enc(token)}&created_at=gt.${enc(new Date(Date.now() - 60000).toISOString())}&select=id&limit=1`);
      if (recent.length) return res.status(429).json({ error: "Please wait before requesting another code." });
      const code = String(randomInt(100000, 1000000));
      const expires_at = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      await sb("share_otps", { method: "POST", body: { token, email, code, expires_at } });
      const ownerId = r.meeting.user_id;
      const o = (await sb(`app_users?id=eq.${ownerId}&select=name,email`))[0] || {};
      const bot = await getBotSender();
      const gToken = (bot && bot.token) || await getValidToken(ownerId);
      const fromAddr = (bot && bot.fromAddress) || o.email;
      if (gToken && fromAddr) {
        const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#1e1b2e;max-width:460px"><p>Your OctoMeet access code for <b>${(r.meeting.title || "the report").replace(/[<>&]/g, "")}</b>:</p><div style="font-size:30px;font-weight:800;letter-spacing:6px;color:#6d28d9;margin:14px 0">${code}</div><p style="color:#64748b;font-size:13px">It expires in 10 minutes. If you didn't request this, ignore it.</p></div>`;
        const delivered = await sendViaGmail(gToken, { to: email, subject: `${code} is your OctoMeet access code`, html, text: `Your OctoMeet access code: ${code} (expires in 10 minutes).`, fromName: `${o.name || "OctoMeet"} via OctoMeet AI`, fromAddress: fromAddr, replyTo: o.email });
        if (!delivered.ok) return res.status(502).json({ error: "Could not send the access code. Try Google sign-in." });
      } else {
        return res.status(503).json({ error: "Email verification is unavailable. Try Google sign-in." });
      }
      return res.status(200).json({ ok: true, emailHint: maskEmail(email) });
    }

    if (action === "verify") {
      const code = String(body.code || "").trim();
      if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: "bad code" });
      const rows = await sb(`share_otps?token=eq.${enc(token)}&consumed=eq.false&order=created_at.desc&limit=1`);
      const row = rows[0];
      if (!row) return res.status(401).json({ error: "no_code" });
      if (row.email !== email || !Number.isFinite(Date.parse(row.expires_at)) || Date.parse(row.expires_at) <= Date.now()) return res.status(401).json({ error: "expired" });
      if ((row.attempts || 0) >= 6) return res.status(429).json({ error: "too_many" });
      // Claim this attempt atomically so parallel guesses cannot all reuse the same counter.
      const attempts = row.attempts || 0;
      const attemptFilter = attempts ? `attempts=eq.${attempts}` : "or=(attempts.is.null,attempts.eq.0)";
      const claimed = await sb(`share_otps?id=eq.${row.id}&consumed=eq.false&${attemptFilter}`, { method: "PATCH", prefer: "return=representation", body: { attempts: attempts + 1 } });
      if (!claimed.length) return res.status(429).json({ error: "Please try again." });
      if (row.code !== code) return res.status(401).json({ error: "wrong_code" });
      const consumed = await sb(`share_otps?id=eq.${row.id}&consumed=eq.false`, { method: "PATCH", prefer: "return=representation", body: { consumed: true } });
      if (!consumed.length) return res.status(401).json({ error: "no_code" });
      res.setHeader("Set-Cookie", issueShareCookie(token, email));
      return res.status(200).json({ ok: true });
    }
    res.status(400).json({ error: "bad action" });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
}
