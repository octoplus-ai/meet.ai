// Persist a manual edit to a report field (Summary / Action Items / Topics / etc.).
// Allowed for the Owner (session) OR an Editor (valid Editor share token). Viewers/none -> reject.
import { sb } from "./lib/supa.js";
import { sessionUserId } from "./lib/session.js";
import { authorizedShare } from "./lib/share.js";

const ALLOWED = new Set(["summary", "next_steps", "topics", "action_items", "key_questions", "highlights", "chapters"]);

export default async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    if (!body.meetingId || !ALLOWED.has(body.field)) return res.status(400).json({ error: "bad request" });
    let allowed = false;
    const uid = await sessionUserId(req);
    if (uid) {
      const m = await sb(`meetings?id=eq.${encodeURIComponent(body.meetingId)}&user_id=eq.${uid}&select=id`);
      if (m.length) allowed = true;
    }
    if (!allowed && body.shareToken) {
      const r = await authorizedShare(req, body.shareToken);
      if (r && r.role === "Editor" && r.meeting.id === body.meetingId) allowed = true;
    }
    if (!allowed) return res.status(403).json({ error: "not authorized" });
    await sb(`reports?meeting_id=eq.${encodeURIComponent(body.meetingId)}`, { method: "PATCH", body: { [body.field]: body.value } });
    res.status(200).json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
}
