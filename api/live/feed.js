// Owner-facing feed for Octo Live Coach.
// GET  ?meetingId=&afterSeq=&afterId= -> { entitled, session, segments, insights } (only new rows).
// POST { insightId, feedback: "up"|"down" } -> records whether a recommendation was useful.
// Only the meeting OWNER (not shared viewers) can read it, and only with the premium add-on.
import { sb } from "../lib/supa.js";
import { currentUser } from "../lib/session.js";
import { hasLiveCoach, UUID_RE } from "../lib/live.js";
import { requireZoomMutation } from "../lib/zoom-security.js";

const enc = encodeURIComponent;
const intParam = (v, d) => { const n = Number(v); return Number.isInteger(n) && n >= -1 ? n : d; };

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    // The OctoMeet Chrome extension (coach panel inside Google Meet) sends the session token as a Bearer header.
    const viaToken = /^Bearer\s/.test(req.headers.authorization || "");
    const user = await currentUser(req, { bearer: true });
    if (!user) return res.status(401).json({ error: "not authenticated" });

    if (req.method === "POST") {
      // Cookie requests must be same-origin JSON (CSRF); a Bearer token is never sent by the browser on its own.
      if (!viaToken) requireZoomMutation(req);
      if (!hasLiveCoach(user)) return res.status(403).json({ entitled: false });
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
      const id = Number(body.insightId), feedback = body.feedback;
      if (!Number.isInteger(id) || id <= 0 || !["up", "down"].includes(feedback)) return res.status(400).json({ error: "bad request" });
      const ins = (await sb(`live_insights?id=eq.${id}&select=id,meeting_id`))?.[0];
      const owned = ins && (await sb(`meetings?id=eq.${enc(ins.meeting_id)}&user_id=eq.${enc(user.id)}&select=id`))?.length;
      if (!owned) return res.status(404).json({ error: "not found" });
      await sb(`live_insights?id=eq.${id}`, { method: "PATCH", body: { feedback } });
      return res.status(200).json({ ok: true });
    }
    if (req.method !== "GET") return res.status(405).json({ error: "GET or POST" });

    if (!hasLiveCoach(user)) return res.status(200).json({ entitled: false });
    const meetingId = String(req.query?.meetingId || "");
    if (!UUID_RE.test(meetingId)) return res.status(400).json({ error: "meetingId required" });
    const owned = (await sb(`meetings?id=eq.${enc(meetingId)}&user_id=eq.${enc(user.id)}&select=id`))?.length;
    if (!owned) return res.status(404).json({ error: "not found" });
    const afterSeq = intParam(req.query.afterSeq, -1), afterId = intParam(req.query.afterId, 0);
    const [session, segments, insights] = await Promise.all([
      sb(`live_sessions?meeting_id=eq.${enc(meetingId)}&select=status,summary,started_at,updated_at`),
      sb(`live_segments?meeting_id=eq.${enc(meetingId)}&seq=gt.${afterSeq}&select=seq,speaker,text,t_ms&order=seq.asc&limit=300`),
      sb(`live_insights?meeting_id=eq.${enc(meetingId)}&id=gt.${Math.max(0, afterId)}&select=id,kind,priority,title,body,quote,source,feedback,created_at&order=id.asc&limit=100`),
    ]);
    return res.status(200).json({ entitled: true, session: session?.[0] || null, segments: segments || [], insights: insights || [] });
  } catch (e) {
    if (e?.code === "invalid_origin" || e?.status === 403) return res.status(403).json({ error: "forbidden" });
    console.error("/api/live/feed error:", e?.code || e?.name || "error");
    return res.status(500).json({ error: "live_unavailable" });
  }
}
