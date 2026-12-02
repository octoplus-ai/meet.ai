// State of the caller's notetaker for ONE Google Meet call, for the OctoMeet Chrome extension's in-call
// button. GET /api/meet-presence?code=abc-defg-hij -> { status, meetingId, botName, liveCoach, appUrl }.
// status: none | scheduled | joining | in_call | recording | processing | done | skipped | error.
// Start/stop reuse /api/recall/start-bot and /api/bot/stop. Auth: session token (Bearer) or cookie.
import { sb } from "./lib/supa.js";
import { parseCookies } from "./lib/session.js";
import { hasLiveCoach } from "./lib/live.js";

const enc = encodeURIComponent;
const APP = (process.env.APP_URL || "https://meet.octoplusteam.com").replace(/\/+$/, "");
export const MEET_CODE_RE = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/;
const LIVE = new Set(["scheduled", "joining", "in_call", "recording", "processing"]);

// The row for THIS call: an active one wins; otherwise the latest row started in the last 12 h
// (Meet codes are reused by recurring meetings, so an old "done" row is not this call).
export function pickPresence(rows, now = Date.now()) {
  const list = Array.isArray(rows) ? rows : [];
  const active = list.find((r) => LIVE.has(r.status));
  if (active) return active;
  return list.find((r) => {
    const t = Date.parse(r.start_time || r.created_at || 0);
    return Number.isFinite(t) && now - t < 12 * 3600000 && t - now < 3600000;
  }) || null;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") return res.status(405).json({ error: "GET only" });
  try {
    const auth = req.headers.authorization || "";
    const t = (auth.startsWith("Bearer ") ? auth.slice(7).trim() : null) || parseCookies(req).om_session;
    if (!t) return res.status(401).json({ error: "not authenticated" });
    const s = await sb(`sessions?token=eq.${enc(t)}&expires_at=gt.${enc(new Date().toISOString())}&select=user_id`);
    if (!s.length) return res.status(401).json({ error: "not authenticated" });
    const uid = s[0].user_id;
    const code = String(req.query?.code || "").toLowerCase();
    if (!MEET_CODE_RE.test(code)) return res.status(400).json({ error: "invalid_meeting_code" });

    const [user] = await sb(`app_users?id=eq.${enc(uid)}&select=id,email,notetaker_name,addons`);
    const rows = await sb(`meetings?user_id=eq.${enc(uid)}&meeting_url=ilike.${enc("*" + code + "*")}&select=id,status,title,start_time,created_at,status_synced_at&order=created_at.desc&limit=10`);
    const m = pickPresence(rows);
    return res.status(200).json({
      status: m ? m.status : "none",
      meetingId: m ? m.id : null,
      botName: (user && user.notetaker_name) || "OctoMeet AI",
      liveCoach: hasLiveCoach(user),
      appUrl: m ? `${APP}/?meeting=${enc(m.id)}` : APP,
    });
  } catch (e) {
    console.error("/api/meet-presence error:", e?.code || e?.name || "error");
    return res.status(500).json({ error: "presence_unavailable" });
  }
}
