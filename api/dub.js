// ElevenLabs video dubbing: dub a meeting recording into another language while PRESERVING each
// participant's own voice/tone (ElevenLabs clones + acts per detected speaker). Async: start ->
// poll status -> stream the dubbed media. Persisted per language in meetings.dubs jsonb.
import { sb } from "./lib/supa.js";
import { parseCookies } from "./lib/session.js";
import { authorizedShare, isRtmsDeleting } from "./lib/share.js";
import { getBot, videoUrl } from "./lib/recall.js";
import { getPlan, hasFeature } from "./lib/plan.js";
import { authorizedRtmsMedia, signedRtmsMediaUrl } from "./lib/rtms-media.js";
import { downloadAllowed } from "./lib/org-access.js";

export const config = { maxDuration: 60 };
const enc = encodeURIComponent;
const EL = "https://api.elevenlabs.io/v1";
const KEY = process.env.ELEVENLABS_API_KEY;

async function ownerMeeting(req, meetingId) {
  const t = parseCookies(req).om_session;
  if (!t || !meetingId) return null;
  const s = await sb(`sessions?token=eq.${enc(t)}&expires_at=gt.${enc(new Date().toISOString())}&select=user_id`);
  if (!s.length) return null;
  const m = await sb(`meetings?id=eq.${enc(meetingId)}&user_id=eq.${enc(s[0].user_id)}&select=id,user_id,bot_id,dubs,duration_min,recording_url,cover_url,capture_mode,status,stage_info`);
  return m.length && !isRtmsDeleting(m[0]) ? { meeting: m[0], ownerId: s[0].user_id } : null;
}
// For media playback: owner session OR a valid share token.
async function anyMeeting(req, meetingId, share) {
  const o = await ownerMeeting(req, meetingId);
  if (o) return o.meeting.capture_mode === "zoom_rtms" ? authorizedRtmsMedia(req, meetingId, null) : o.meeting;
  if (share) {
    const native = await authorizedRtmsMedia(req, meetingId, share);
    if (native) return native;
    const r = await authorizedShare(req, share, { meetingId });
    if (r?.meeting?.id === meetingId && r.meeting.capture_mode !== "zoom_rtms") {
      const m = await sb(`meetings?id=eq.${enc(meetingId)}&select=id,user_id,bot_id,dubs,duration_min,capture_mode`);
      if (m.length && m[0].capture_mode !== "zoom_rtms") return m[0];
    }
  }
  return null;
}

export default async function handler(req, res) {
  try {
    const url = new URL(req.url, "http://x");

    // GET media: stream the dubbed file for a language.
    if (req.method === "GET") {
      if (!KEY) return res.status(501).end();
      const meetingId = url.searchParams.get("meetingId");
      const lang = url.searchParams.get("lang");
      const m = await anyMeeting(req, meetingId, url.searchParams.get("share"));
      if (!m) return res.status(401).end();
      const dub = (m.dubs && m.dubs[lang]) || null;
      if (!dub || !dub.id) return res.status(404).end();
      // Downloads need the owner's company permission: without it, no "save as" (download=1) and no request
      // without Range (a whole file); ranged playback is unchanged. A deterrent, not DRM (see api/media/access.js).
      const wholeFile = url.searchParams.get("download") === "1" || !req.headers.range;
      if (wholeFile && !(await downloadAllowed({ access: "owner", meeting: m }, null))) return res.status(403).end();
      // Pass through the browser's Range header so the dubbed video seeks smoothly (a plain full
      // download would re-fetch the whole file on every scrub).
      const range = req.headers.range;
      const up = await fetch(`${EL}/dubbing/${enc(dub.id)}/audio/${enc(lang)}`, { headers: { "xi-api-key": KEY, ...(range ? { Range: range } : {}) } });
      if (!up.ok && up.status !== 206) return res.status(502).end();
      res.status(up.status === 206 ? 206 : 200);
      res.setHeader("Content-Type", up.headers.get("content-type") || "video/mp4");
      res.setHeader("Accept-Ranges", up.headers.get("accept-ranges") || "bytes");
      const cr = up.headers.get("content-range"); if (cr) res.setHeader("Content-Range", cr);
      const cl = up.headers.get("content-length"); if (cl) res.setHeader("Content-Length", cl);
      res.setHeader("Cache-Control", "private, no-store");
      res.end(Buffer.from(await up.arrayBuffer()));
      return;
    }

    if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
    if (!KEY) return res.status(501).json({ error: "no_elevenlabs_key" });
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const a = await ownerMeeting(req, body.meetingId);
    if (!a) return res.status(401).json({ error: "not authorized" });
    const m = a.meeting;
    const lang = String(body.lang || "").slice(0, 8);
    if (!lang) return res.status(400).json({ error: "no lang" });
    const dubs = (m.dubs && typeof m.dubs === "object") ? m.dubs : {};

    // Diagnostic: report the ElevenLabs plan + remaining credits so the UI can tell the user
    // exactly why a dub can't run (e.g. out of credits) instead of a vague failure.
    if (body.action === "account") {
      const r = await fetch(`${EL}/user/subscription`, { headers: { "xi-api-key": KEY } });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) return res.status(200).json({ ok: false, detail: (d && (d.detail && d.detail.message || d.message)) || `elevenlabs ${r.status}` });
      const remaining = Math.max(0, (d.character_limit || 0) - (d.character_count || 0));
      return res.status(200).json({ ok: true, tier: d.tier || "free", used: d.character_count || 0, limit: d.character_limit || 0, remaining, canDub: remaining > 0 });
    }

    if (body.action === "status") {
      const dub = dubs[lang];
      if (!dub || !dub.id) return res.status(200).json({ status: "none" });
      const r = await fetch(`${EL}/dubbing/${enc(dub.id)}`, { headers: { "xi-api-key": KEY } });
      const d = await r.json().catch(() => ({}));
      const status = d.status || dub.status || "dubbing"; // "dubbing" | "dubbed" | "failed"
      dubs[lang] = { ...dub, status };
      await sb(`meetings?id=eq.${enc(m.id)}`, { method: "PATCH", body: { dubs } });
      return res.status(200).json({ status, ready: status === "dubbed" });
    }

    // action: start. If this language was already dubbed, just hand it back - never re-dub (that
    // would spend ElevenLabs credits again). The client switches to it instantly (free, no gate).
    if (dubs[lang] && dubs[lang].id && dubs[lang].status === "dubbed") {
      return res.status(200).json({ id: dubs[lang].id, status: "dubbed", ready: true, cached: true });
    }
    // PLAN GATE: starting a NEW dub spends ElevenLabs credits, so it is a paid feature. Fails open
    // (plan===null on a lookup error -> allow) so a real customer is never blocked by a transient DB issue.
    const plan = await getPlan(a.ownerId);
    if (plan && !hasFeature(plan, "dubbing")) return res.status(403).json({ error: "upgrade_required", feature: "dubbing", plan });
    // In-house recordings live at meetings.recording_url (R2) - getBot only resolves real Recall
    // bot ids, so that path stays the fallback.
    let src = null;
    if (m.capture_mode === "zoom_rtms") src = signedRtmsMediaUrl({ ...m, user_id: a.ownerId }, "recording", { ttl: 900 });
    else if (m.capture_mode === "inhouse_bot" && m.recording_url) src = m.recording_url;
    else { const bot = m.bot_id ? await getBot(m.bot_id) : null; src = bot ? videoUrl(bot) : null; }
    if (!src) return res.status(400).json({ error: "no_recording", detail: "This meeting has no downloadable recording to dub." });

    const form = new FormData();
    form.append("source_url", src);
    form.append("target_lang", lang);
    form.append("num_speakers", "0"); // auto-detect speakers -> one cloned voice per participant
    form.append("mode", "automatic");
    const r = await fetch(`${EL}/dubbing`, { method: "POST", headers: { "xi-api-key": KEY }, body: form });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.dubbing_id) return res.status(502).json({ error: "dub_failed", detail: (d && (d.detail && d.detail.message || d.message)) || JSON.stringify(d).slice(0, 200) });
    dubs[lang] = { id: d.dubbing_id, status: "dubbing", startedAt: new Date().toISOString() };
    await sb(`meetings?id=eq.${enc(m.id)}`, { method: "PATCH", body: { dubs } });
    return res.status(200).json({ id: d.dubbing_id, status: "dubbing" });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
}
