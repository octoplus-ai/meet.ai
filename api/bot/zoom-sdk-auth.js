// Zoom Meeting SDK bot credentials (worker -> app, bot-secret auth). POST { meetingId }.
// Returns a short-lived SDK JWT and a fresh OBF token so the bot joins this meeting on its owner's behalf.
// Only for an active in-house Zoom meeting whose owner connected Zoom with the user:read:token scope.
// Tokens are never stored, logged or echoed in errors; responses are no-store.
import { timingSafeEqual } from "node:crypto";
import { sb } from "../lib/supa.js";
import { getZoomConnection, getZoomObfToken } from "../lib/zoom.js";
import { zoomSdkCredentials, zoomSdkEnabled, zoomSdkJwt, zoomSdkReady } from "../lib/zoom-sdk.js";
import { parseMeetingUrl } from "../../shared/meeting-platform.js";

const enc = encodeURIComponent;
const ACTIVE = "scheduled,joining,in_call,recording";

function sameSecret(given, expected) {
  const a = Buffer.from(String(given || "")), b = Buffer.from(String(expected || ""));
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

export function createZoomSdkAuthHandler({ env = process.env, database = sb, getConnection = getZoomConnection, getObfToken = getZoomObfToken, now = Date.now } = {}) {
  return async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });
    const given = req.headers["x-bot-ingest-secret"] || (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
    if (!sameSecret(given, env.BOT_INGEST_SECRET)) return res.status(401).json({ error: "unauthorized" });
    if (!zoomSdkEnabled(env)) return res.status(409).json({ error: "zoom_sdk_disabled" });
    let body;
    try { body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {}); } catch { body = {}; }
    const meetingId = String(body.meetingId || "");
    if (!/^[A-Za-z0-9-]{1,64}$/.test(meetingId)) return res.status(400).json({ error: "invalid_request" });
    try {
      const meeting = (await database(`meetings?id=eq.${enc(meetingId)}&capture_mode=eq.inhouse_bot&status=in.(${ACTIVE})&select=id,user_id,meeting_url&limit=1`))?.[0];
      if (!meeting?.user_id) return res.status(404).json({ error: "meeting_not_active" });
      let parsed;
      try { parsed = parseMeetingUrl(meeting.meeting_url); } catch { return res.status(404).json({ error: "meeting_not_active" }); }
      if (parsed.platform !== "zoom" || !parsed.meetingId) return res.status(404).json({ error: "meeting_not_active" });
      const connection = await getConnection(meeting.user_id);
      if (!connection || connection.needs_reconnect) return res.status(409).json({ error: "zoom_not_connected" });
      if (!zoomSdkReady(connection)) return res.status(409).json({ error: "zoom_scope_missing" });
      let obfToken;
      try { obfToken = await getObfToken(meeting.user_id, parsed.meetingId); }
      catch (error) {
        if (["zoom_not_connected", "zoom_reconnect_required"].includes(error?.code)) return res.status(409).json({ error: "zoom_not_connected" });
        return res.status(error?.code === "zoom_rate_limited" ? 429 : 502).json({ error: "zoom_obf_unavailable" });
      }
      return res.status(200).json({ sdkJwt: zoomSdkJwt(zoomSdkCredentials(env), { now: now() }), obfToken });
    } catch {
      return res.status(503).json({ error: "zoom_sdk_auth_unavailable" });
    }
  };
}

export default createZoomSdkAuthHandler();
