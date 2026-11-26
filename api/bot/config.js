// Bot runtime config: the worker fetches per-meeting recording settings at boot (secret-authed,
// read-only). Currently just the "training PiP" toggle (show the active speaker's camera over a
// screen share). Preference lookup errors disable optional capture, not the main recording.
import { sb } from "../lib/supa.js";

const enc = encodeURIComponent;

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const SECRET = process.env.BOT_INGEST_SECRET;
    const given = req.headers["x-bot-ingest-secret"] || (req.headers.authorization || "").replace(/^Bearer\s+/i, "") || "";
    if (!SECRET || given !== SECRET) return res.status(401).json({ error: "unauthorized" });
    if (req.method !== "GET") return res.status(405).json({ error: "method_not_allowed" });

    const meetingId = (req.query && req.query.meetingId) || "";
    if (!meetingId) return res.status(400).json({ error: "meetingId required" });

    const rows = await sb(`meetings?id=eq.${enc(meetingId)}&select=user_id`);
    const uid = rows[0] && rows[0].user_id;
    if (!uid) return res.status(404).json({ error: "meeting_not_found", pipDuringShare: false });
    let pipDuringShare = false;
    let pipCorner = "br"; // default placement of the separately recorded, movable camera
    if (uid) {
      const u = await sb(`app_users?id=eq.${enc(uid)}&select=sharing_prefs`);
      if (!u[0]) return res.status(404).json({ error: "owner_not_found", pipDuringShare: false });
      const prefs = (u[0] && u[0].sharing_prefs && typeof u[0].sharing_prefs === "object") ? u[0].sharing_prefs : {};
      pipDuringShare = prefs.pipDuringShare !== false; // only OFF if the owner explicitly disabled capture
      if (/^(tl|tr|bl|br)$/.test(prefs.pipCorner || "")) pipCorner = prefs.pipCorner;
    }
    return res.status(200).json({ pipDuringShare, pipCorner });
  } catch (e) {
    return res.status(503).json({ error: "capture_preferences_unavailable", pipDuringShare: false, pipCorner: "br" });
  }
}
