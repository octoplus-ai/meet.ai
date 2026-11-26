// Lightweight existence check: which saved generations (AI doc / slide deck) already exist for a
// meeting, so the UI can default the button to "open the previous one" instead of regenerating.
// Requires the owner session or a verified/readable share and never exposes private artifact data.
import { sb } from "./lib/supa.js";
import { sessionUserId } from "./lib/session.js";
import { authorizedShare } from "./lib/share.js";
import { artifactKey } from "./lib/limits.js";
import { parseBody, sendAIError } from "./lib/ai.js";

const enc = encodeURIComponent;

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!["GET", "POST"].includes(req.method)) return res.status(405).json({ error: "method_not_allowed" });
  try {
    const body = req.method === "POST"
      ? parseBody(req)
      : (req.query || {});
    let userId = null, meetingId = body.meetingId;

    const uid = await sessionUserId(req);
    if (!uid && !body.shareToken) return res.status(401).json({ error: "not_authenticated" });
    if (uid) {
      if (meetingId) {
        const m = await sb(`meetings?id=eq.${enc(meetingId)}&user_id=eq.${enc(uid)}&select=id`);
        if (m.length) userId = uid;
      }
    }
    // Shared viewer: artifacts belong to the report OWNER, keyed by the meeting id.
    if (!userId && body.shareToken) {
      const r = await authorizedShare(req, body.shareToken);
      if (r && r.meeting) { meetingId = r.meeting.id; userId = r.meeting.user_id; }
    }
    if (!userId || !meetingId) return res.status(uid ? 403 : 401).json({ error: "not_authorized" });

    const akey = artifactKey([meetingId]);
    const rows = await sb(`artifacts?user_id=eq.${enc(userId)}&akey=eq.${enc(akey)}&select=kind`);
    const kinds = new Set((rows || []).map((r) => r.kind));
    return res.status(200).json({ doc: kinds.has("doc"), deck: kinds.has("deck") || kinds.has("deck_img") });
  } catch (e) {
    return sendAIError(res, e);
  }
}
