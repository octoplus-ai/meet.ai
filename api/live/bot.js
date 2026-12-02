// Worker <-> app channel for Octo Live Coach (secret-auth, same secret as /api/bot/*).
// GET  ?meetingId=  -> { enabled } : whether the meeting owner has the premium add-on. The worker only
//                     opens the (billed) live speech stream when this says true.
// POST { meetingId, segments:[{seq,speaker,text,tMs}], final?, asrSeconds? } -> stores the finished
//                     turns and runs the live analysis when one is due.
import { sb } from "../lib/supa.js";
import { hasLiveCoach, botSecretOk, sanitizeSegments, runAnalysis, liveClient, UUID_RE } from "../lib/live.js";

const enc = encodeURIComponent;

async function loadMeeting(meetingId) {
  const m = (await sb(`meetings?id=eq.${enc(meetingId)}&select=id,user_id,title,status`))?.[0];
  if (!m) return {};
  const owner = (await sb(`app_users?id=eq.${enc(m.user_id)}&select=id,email,name,addons`))?.[0];
  return { meeting: m, owner };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (!botSecretOk(req)) return res.status(401).json({ error: "unauthorized" });
    const body = req.method === "POST" ? (typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {})) : {};
    const meetingId = String((req.method === "GET" ? req.query?.meetingId : body.meetingId) || "");
    if (!UUID_RE.test(meetingId)) return res.status(400).json({ error: "meetingId required" });
    const { meeting, owner } = await loadMeeting(meetingId);
    if (!meeting) return res.status(404).json({ error: "meeting not found" });
    const enabled = !!process.env.ANTHROPIC_API_KEY && hasLiveCoach(owner);

    if (req.method === "GET") return res.status(200).json({ enabled });
    if (req.method !== "POST") return res.status(405).json({ error: "GET or POST" });
    if (!enabled) return res.status(403).json({ enabled: false });
    if (["done", "skipped"].includes(meeting.status) && !body.final) return res.status(409).json({ error: "meeting closed" });

    const nowIso = new Date().toISOString();
    await sb("live_sessions?on_conflict=meeting_id", {
      method: "POST", body: { meeting_id: meeting.id, user_id: meeting.user_id }, prefer: "resolution=ignore-duplicates",
    });
    const segments = sanitizeSegments(body.segments);
    if (segments.length) {
      await sb("live_segments?on_conflict=meeting_id,seq", {
        method: "POST", body: segments.map((s) => ({ ...s, meeting_id: meeting.id })), prefer: "resolution=merge-duplicates",
      });
    }
    const asr = Number(body.asrSeconds);
    await sb(`live_sessions?meeting_id=eq.${enc(meeting.id)}`, {
      method: "PATCH",
      body: { updated_at: nowIso, ...(body.final ? { status: "ended" } : {}), ...(Number.isFinite(asr) && asr >= 0 ? { asr_seconds: Math.min(Math.round(asr), 4 * 3600) } : {}) },
    });

    let analysis = { ran: null, added: 0 };
    try { analysis = await runAnalysis({ sb, client: liveClient(), meeting, owner, final: !!body.final }); }
    catch (e) { console.warn("live analysis error:", e?.code || e?.name || "error"); }
    return res.status(200).json({ ok: true, stored: segments.length, ...analysis });
  } catch (e) {
    console.error("/api/live/bot error:", e?.code || e?.name || "error");
    return res.status(500).json({ error: "live_unavailable" });
  }
}
