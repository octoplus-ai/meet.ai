// In-house bot live status updates (secret-auth). The worker/orchestrator posts state transitions
// so the UI shows "recording live", "processing", etc. Never overwrites a finished ("done") meeting.
// POST { secret, meetingId?|botId?, status, error? }  status: joining|in_call|recording|processing|error
import { sb } from "../lib/supa.js";
import { isOwnedMediaRef } from "../lib/media.js";

const enc = encodeURIComponent;
const ALLOWED = ["scheduled", "joining", "in_call", "recording", "processing", "error"];

export default async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  try {
    const SECRET = process.env.BOT_INGEST_SECRET;
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const given = body.secret || (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
    if (!SECRET || given !== SECRET) return res.status(401).json({ error: "unauthorized" });
    const status = String(body.status || "");
    if (!ALLOWED.includes(status)) return res.status(400).json({ error: "bad status" });

    let rows = [];
    if (body.meetingId) rows = await sb(`meetings?id=eq.${enc(body.meetingId)}&select=id,user_id,status,stage_info`);
    else if (body.botId) rows = await sb(`meetings?bot_id=eq.${enc(body.botId)}&select=id,user_id,status,stage_info`);
    const m = rows[0];
    if (!m) return res.status(404).json({ error: "meeting not found" });
    if (["done", "skipped"].includes(m.status) || m.stage_info?.deletion) return res.status(200).json({ ok: true, skipped: "terminal meeting" });

    const patch = { status, status_synced_at: new Date().toISOString() };
    if (status === "error") patch.error = String(body.error || "bot error").slice(0, 300);
    // Link the recording AS SOON AS the worker uploads it (mid-delivery), not only at the final ingest. If the
    // worker then dies during transcription/analysis, the video is still recoverable instead of silently lost.
    if (body.recordingUrl) {
      if (!isOwnedMediaRef(m, "recording", body.recordingUrl)) return res.status(400).json({ error: "invalid_media_reference" });
      patch.recording_url = body.recordingUrl;
    }
    await sb(`meetings?id=eq.${enc(m.id)}`, { method: "PATCH", body: patch });
    res.status(200).json({ ok: true, status });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
}
