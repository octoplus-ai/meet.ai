// State of the caller's notetaker for ONE Google Meet call, for the OctoMeet Chrome extension's in-call
// button. GET /api/meet-presence?code=abc-defg-hij -> { status, meetingId, botName, liveCoach, appUrl }.
// status: none | scheduled | joining | in_call | recording | processing | done | skipped | error.
// Start/stop reuse /api/recall/start-bot and /api/bot/stop. Auth: session token (Bearer) or cookie.
// Extension 3.1+ adds &hybrid=1 once its owner is inside the call: in hybrid mode the notetaker then waits a few
// minutes for a click on the extension icon (api/lib/capture-mode.js), and the answer carries
// hybrid: { mode, waitMin, hold: { kind, until, active, remainingMs } | null }. Without the flag nothing changes.
import { sb } from "./lib/supa.js";
import { parseCookies } from "./lib/session.js";
import { hasLiveCoach } from "./lib/live.js";
import { loadOrg } from "./lib/org-access.js";
import { stopOrchestratorJob } from "./lib/orch.js";
import { effectiveCaptureMode, hybridWaitMin, decideHybridHold, holdView } from "./lib/capture-mode.js";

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

// Make (once) the hybrid hold for this call's notetaker row and describe it for the extension.
// Guarded writes: a row that changed meanwhile (admitted, taken over, rescheduled) keeps its state.
export async function applyHybrid(user, row, { database = sb, stopJob = stopOrchestratorJob, getOrg = loadOrg, env = process.env, now = Date.now() } = {}) {
  const org = user?.org_id ? await getOrg(user.org_id).catch(() => null) : null;
  const mode = effectiveCaptureMode(user, org);
  const waitMin = hybridWaitMin(user, org, env);
  const out = { mode, waitMin, hold: null };
  const d = decideHybridHold(row, { mode, now, waitMs: waitMin * 60000 });
  if (d.action === "existing") out.hold = holdView(d.hold, now);
  if (d.action !== "hold" && d.action !== "lobby") return out;
  const guard = `meetings?id=eq.${enc(row.id)}&status=eq.${enc(row.status)}` +
    (row.status_synced_at ? `&status_synced_at=eq.${enc(row.status_synced_at)}` : "&status_synced_at=is.null");
  const stage = { ...(row.stage_info && typeof row.stage_info === "object" ? row.stage_info : {}), hybridHold: d.hold };
  const body = d.action === "hold"
    ? { stage_info: stage, status: "scheduled", status_synced_at: new Date(now).toISOString() }
    : { stage_info: stage };
  const updated = await database(guard, { method: "PATCH", prefer: "return=representation", body });
  if (!updated?.length) return out;
  if (d.action === "hold") await stopJob(row.id).catch(() => {}); // the notetaker has not knocked: cancel it for now
  out.hold = holdView(d.hold, now);
  return out;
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

    const [user] = await sb(`app_users?id=eq.${enc(uid)}&select=id,email,notetaker_name,addons,org_id,policy`);
    const rows = await sb(`meetings?user_id=eq.${enc(uid)}&meeting_url=ilike.${enc("*" + code + "*")}&select=id,status,title,start_time,created_at,status_synced_at,meeting_url,capture_mode,org_primary_id,stage_info&order=created_at.desc&limit=10`);
    const m = pickPresence(rows);
    let hybrid;
    if (req.query?.hybrid === "1" && user) {
      try { hybrid = await applyHybrid(user, m); }
      catch (e) { hybrid = { mode: "bot", waitMin: 0, hold: null }; console.error("/api/meet-presence hybrid:", e?.code || e?.name || "error"); }
    }
    return res.status(200).json({
      status: m ? m.status : "none",
      meetingId: m ? m.id : null,
      botName: (user && user.notetaker_name) || "OctoMeet AI",
      liveCoach: hasLiveCoach(user),
      appUrl: m ? `${APP}/?meeting=${enc(m.id)}` : APP,
      ...(hybrid ? { hybrid } : {}),
    });
  } catch (e) {
    console.error("/api/meet-presence error:", e?.code || e?.name || "error");
    return res.status(500).json({ error: "presence_unavailable" });
  }
}
