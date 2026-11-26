// Botless finish relay: the add-on posts here when the capture stops. We create the meetings
// row IMMEDIATELY (the app shows "processing" even if ASR takes minutes or dies) and
// mint a per-meeting HMAC upload pass so the panel POSTs the audio blob DIRECTLY
// to the orchestrator (/media/upload), which uploads to AssemblyAI and calls back
// /api/media/ingest. Vercel caps request bodies at ~4.5MB, so the audio can never come through here.
// POST { meetingCode, title, durationMin?, calendarEventId? } - session auth.
import { createHmac, createHash } from "node:crypto";
import { sb } from "../lib/supa.js";
import { sessionUserId } from "../lib/session.js";
import { recordingGate } from "../lib/plan.js";

const enc = encodeURIComponent;
async function sessionUser(req, body) {
  return sessionUserId(req, { allowBearer: true, token: body?.token });
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  try {
    let body;
    try { body = typeof req.body === "object" && req.body ? req.body : JSON.parse(req.body || "{}"); }
    catch { return res.status(400).json({ error: "invalid_json" }); }
    const uid = await sessionUser(req, body);
    if (!uid) return res.status(401).json({ error: "not authenticated" });
    // The browser must upload bytes with a short-lived ticket. Accepting arbitrary
    // URLs here turned this endpoint into a paid external-fetch relay.
    if (body.audioUrl != null) return res.status(400).json({ error: "upload_required", message: "Upload the media file using the authorized upload ticket." });
    const durationMin = body.durationMin == null ? null : Number(body.durationMin);
    if (durationMin !== null && (!["number", "string"].includes(typeof body.durationMin) || !Number.isFinite(durationMin) || durationMin <= 0 || durationMin > 120)) return res.status(400).json({ error: "invalid_duration" });
    if (body.meetingCode != null && !/^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(body.meetingCode)) return res.status(400).json({ error: "invalid_meeting_code" });
    if (body.title != null && (typeof body.title !== "string" || body.title.length > 300)) return res.status(400).json({ error: "invalid_title" });
    if (body.calendarEventId != null && (typeof body.calendarEventId !== "string" || body.calendarEventId.length > 1024)) return res.status(400).json({ error: "invalid_calendar_event" });
    const OWN = process.env.BOT_ORCHESTRATOR_URL;
    if (!OWN) return res.status(501).json({ error: "orchestrator not configured" });
    if (!process.env.ORCH_SHARED_SECRET || !process.env.BOT_INGEST_SECRET) return res.status(503).json({ error: "upload authentication is not configured" });
    const gate = await recordingGate(uid);
    if (!gate.allow) return res.status(gate.unavailable ? 503 : 402).json({ error: gate.reason || "recording limit reached" });
    if (durationMin != null && durationMin > gate.maxMeetingMin) return res.status(402).json({ error: "recording_duration_limit" });
    const created = await sb("meetings", {
      method: "POST", prefer: "return=representation",
      body: {
        user_id: uid, title: body.title?.trim() || "Live meeting", source: body.source === "Upload" ? "Upload" : "Meet (botless)",
        meeting_url: body.meetingCode ? "https://meet.google.com/" + body.meetingCode : null,
        status: "processing", capture_mode: "media_api",
        start_time: new Date(Date.now() - (durationMin || 0) * 60000).toISOString(),
        duration_min: durationMin, calendar_event_id: body.calendarEventId || null,
      },
    });
    const row = created[0];

    const expires = Math.floor(Date.now() / 1000) + 15 * 60;
    const signature = createHmac("sha256", process.env.ORCH_SHARED_SECRET).update(`${row.id}:${expires}`).digest("hex");
    const pass = `${expires}.${signature}`;
    // Persist only a hash; the orchestrator revalidates the row and owner before
    // buffering and before ASR. A canceled/deleted meeting cannot reuse a saved pass.
    await sb(`meetings?id=eq.${enc(row.id)}&user_id=eq.${enc(uid)}`, { method: "PATCH", body: {
      stage_info: { ...(row.stage_info || {}), upload: { passHash: createHash("sha256").update(pass).digest("hex"), expiresAt: expires * 1000 } },
    } });
    return res.status(200).json({ ok: true, meetingId: row.id, uploadUrl: OWN.replace(/\/$/, "") + "/media/upload", pass });
  } catch (e) {
    console.error("media finish error:", e?.name || "Error");
    res.status(500).json({ error: "upload_preparation_failed" });
  }
}
