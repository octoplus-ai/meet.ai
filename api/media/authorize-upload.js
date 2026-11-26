// Internal revocation check used by the orchestrator before accepting audio bytes
// and again before billable transcription. Never returns meeting content or tokens.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { sb } from "../lib/supa.js";
import { isAllowedEmail } from "../lib/session.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  const secret = process.env.BOT_INGEST_SECRET;
  if (!secret || req.headers?.["x-bot-ingest-secret"] !== secret) return res.status(401).json({ error: "unauthorized" });
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const { meetingId, uploadPass } = body;
    if (!/^[A-Za-z0-9-]{1,100}$/.test(meetingId || "") || typeof uploadPass !== "string" || uploadPass.length > 160) return res.status(400).json({ error: "invalid_upload" });
    const [expires, signature, extra] = uploadPass.split(".");
    const expiresAt = Number(expires) * 1000;
    if (!process.env.ORCH_SHARED_SECRET || extra || !/^\d+$/.test(expires || "") || !/^[a-f0-9]{64}$/.test(signature || "") || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() || expiresAt > Date.now() + 16 * 60000) return res.status(403).json({ error: "invalid_upload" });
    const expected = createHmac("sha256", process.env.ORCH_SHARED_SECRET).update(`${meetingId}:${expires}`).digest();
    if (!timingSafeEqual(expected, Buffer.from(signature, "hex"))) return res.status(403).json({ error: "invalid_upload" });
    const meeting = (await sb(`meetings?id=eq.${encodeURIComponent(meetingId)}&select=id,user_id,status,capture_mode,stage_info`))?.[0];
    const grant = meeting?.stage_info?.upload;
    if (!meeting || meeting.status !== "processing" || meeting.capture_mode !== "media_api" || meeting.stage_info?.deletion || grant?.expiresAt !== expiresAt || grant?.passHash !== createHash("sha256").update(uploadPass).digest("hex")) return res.status(403).json({ error: "upload_revoked" });
    const owner = (await sb(`app_users?id=eq.${encodeURIComponent(meeting.user_id)}&select=email`))?.[0];
    if (!owner || !isAllowedEmail(owner.email)) return res.status(403).json({ error: "upload_revoked" });
    return res.status(200).json({ ok: true });
  } catch {
    return res.status(503).json({ error: "upload_authorization_unavailable" });
  }
}
