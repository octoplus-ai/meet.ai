// Receives a botless (Meet Media API) capture: the transcript turns + meeting info. Two callers:
//  - the add-on panel posting its live-caption turns directly (session auth), and
//  - the orchestrator's ASR worker calling back with diarized turns for an uploaded recording
//    (BOT_INGEST_SECRET + meetingId, same contract as api/bot/ingest.js).
// Builds the SAME rich AI report the bot paths produce, so the whole app works identically.
import { sb } from "../lib/supa.js";
import { sessionUserId } from "../lib/session.js";
import { analyzeTranscript, ANALYSIS_VERSION, sanitizeSpeakerMap, notifyParticipants } from "../lib/process.js";
import { timingSafeEqual } from "node:crypto";
import { AIError, parseBody, sendAIError } from "../lib/ai.js";
import { takeBudget } from "../lib/ai-budget.js";
import { isOwnedMediaRef, isMediaDeleted } from "../lib/media.js";
import { saveMediaReport } from "../lib/report-delivery.js";

export const config = { maxDuration: 180 };

const enc = encodeURIComponent;
const SPK_LABEL = /^Speaker [A-Z]{1,2}$/; // raw diarization labels are not name hints

async function userId(req, body) {
  return sessionUserId(req, { allowBearer: true, token: body?.token });
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  try {
    const body = parseBody(req);

    // Auth: worker/orchestrator secret first (it also uses the Authorization header, so it must
    // never be mistaken for a session token), then the user's session for direct panel posts.
    const SECRET = process.env.BOT_INGEST_SECRET;
    const given = body.secret || req.headers["x-bot-ingest-secret"] || (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
    const secretAuth = !!(SECRET && typeof given === "string" && Buffer.byteLength(SECRET) === Buffer.byteLength(given) && timingSafeEqual(Buffer.from(SECRET), Buffer.from(given)) && body.meetingId);
    let uid = null, meeting = null;
    if (secretAuth) {
      const rows = await sb(`meetings?id=eq.${enc(body.meetingId)}&select=*`);
      meeting = rows[0];
      if (!meeting) return res.status(404).json({ error: "meeting_not_found" });
      if (isMediaDeleted(meeting)) return res.status(409).json({ error: "meeting_deleted" });
      if (meeting.status === "done") return res.status(200).json({ ok: true, alreadyDone: true, meeting_id: meeting.id });
      uid = meeting.user_id;
    } else {
      uid = await userId(req, body);
      if (!uid) return res.status(401).json({ error: "not authenticated" });
      if (body.meetingId) {
        meeting = (await sb(`meetings?id=eq.${enc(body.meetingId)}&user_id=eq.${enc(uid)}&select=*`))?.[0];
        if (!meeting) return res.status(404).json({ error: "meeting_not_found" });
        if (isMediaDeleted(meeting)) return res.status(409).json({ error: "meeting_deleted" });
        if (meeting.status === "done") return res.status(200).json({ ok: true, alreadyDone: true, meeting_id: meeting.id });
      }
    }

    if (body.turns != null && !Array.isArray(body.turns)) throw new AIError(400, "invalid_transcript", "La transcripción no es válida.");
    const inputTurns = body.turns || [];
    if (inputTurns.length > 20000 || inputTurns.some((t) => !t || typeof t.text !== "string" || (t.speaker != null && typeof t.speaker !== "string") || (t.t != null && !["string","number"].includes(typeof t.t))) || inputTurns.reduce((sum,t) => sum+t.text.length+(t.speaker?.length || 0),0) > 250000) throw new AIError(400, "invalid_transcript", "La transcripción es inválida o demasiado larga.");
    const turns = inputTurns.map((t) => ({ text: t.text, speaker: t.speaker?.slice(0,200) || "Speaker", t: t.t == null ? "" : String(t.t).slice(0,30) })).filter((t) => t.text.trim());
    const meetingCode = body.meetingCode || null;
    if (meetingCode && !/^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(meetingCode)) throw new AIError(400,"invalid_meeting","El código de reunión no es válido.");
    if (body.durationMin != null && (!Number.isFinite(body.durationMin) || body.durationMin < 0 || body.durationMin > 240)) throw new AIError(400,"invalid_duration","La duración no es válida.");
    const meetingUrl = meetingCode ? `https://meet.google.com/${meetingCode}` : (meeting && meeting.meeting_url) || null;
    const title = typeof body.title === "string" ? body.title.slice(0,250) : (meeting && meeting.title) || "Live meeting";

    // Reuse only a LIVE row for this URL (a finished meeting on the same recurring link must
    // never be overwritten). The secret path already resolved its row by id above.
    if (!meeting && meetingUrl) {
      const since = new Date(Date.now() - 6 * 3600000).toISOString();
      const ex = await sb(`meetings?user_id=eq.${uid}&meeting_url=eq.${encodeURIComponent(meetingUrl)}&capture_mode=eq.media_api&status=eq.processing&created_at=gte.${encodeURIComponent(since)}&select=*&order=created_at.desc&limit=1`);
      meeting = ex[0];
    }
    if (!meeting) {
      const created = await sb("meetings", {
        method: "POST", prefer: "return=representation",
        body: {
          user_id: uid, title, source: "Meet (botless)", meeting_url: meetingUrl, status: "processing",
          capture_mode: "media_api", start_time: new Date().toISOString(), duration_min: body.durationMin || null,
          calendar_event_id: body.calendarEventId || null,
        },
      });
      meeting = created[0];
    }
    if (!meeting || isMediaDeleted(meeting)) throw new AIError(409,"meeting_deleted","La reunión ya no está disponible.");
    if (body.recordingUrl && !isOwnedMediaRef(meeting,"recording",body.recordingUrl)) throw new AIError(400,"invalid_media_reference","La grabación no pertenece a esta reunión.");
    const mediaPatch = { status_synced_at: new Date().toISOString(), capture_mode: "media_api" };
    if (body.recordingUrl) mediaPatch.recording_url = body.recordingUrl;
    if (body.durationMin) mediaPatch.duration_min = body.durationMin;
    const text = turns.map((t) => `${t.t ? `[${t.t}] ` : ""}${t.speaker}: ${t.text}`).join("\n").trim();
    // Persist source and private playback before any provider call; retry cannot erase an old report.
    await saveMediaReport(uid,meeting.id,text ? { transcript: text } : null,mediaPatch);

    // ASR failed upstream: keep the recording, surface the error, never fabricate a report.
    if (!turns.length && body.asrError) {
      await saveMediaReport(uid,meeting.id,null,{ status: "error", error: "No se pudo transcribir la grabación. La grabación se conserva para reintentar.", status_synced_at: new Date().toISOString() });
      return res.status(200).json({ ok: false, error: "asr failed" });
    }
    if (!text) {
      const p = { status: "error", error: "No speech was captured in this meeting.", status_synced_at: new Date().toISOString() };
      if (body.recordingUrl) p.recording_url = body.recordingUrl;
      if (body.durationMin) p.duration_min = body.durationMin;
      await saveMediaReport(uid,meeting.id,null,p);
      return res.status(200).json({ ok: false, skipped: "no transcript" });
    }

    // Real-people hints for the speaker-identification pass: request attendees (add-on knows the
    // invite) + the row's calendar attendees + non-label caption speaker names.
    const hintNames = [...new Set([
      ...(Array.isArray(body.attendees) ? body.attendees.map((a) => (typeof a === "string" ? a : a && (a.name || a.email))).filter(Boolean) : []),
      ...(Array.isArray(meeting.attendees) ? meeting.attendees.map((a) => a && (a.name || a.email)).filter(Boolean) : []),
      ...turns.map((t) => t.speaker).filter((n) => n && !SPK_LABEL.test(n)),
    ])];

    await takeBudget(uid,"report-analysis",5);
    const ai = await analyzeTranscript(text, title, hintNames);
    if (!(ai.summary && ai.summary.trim())) {
      await saveMediaReport(uid,meeting.id,null,{ status: "processing", status_synced_at: new Date().toISOString() });
      return res.status(200).json({ ok: false, skipped: "analysis empty - retry" });
    }

    // Swap diarization labels for the real names the analysis identified, and persist the RENAMED
    // dialog. Omit the stamp entirely when a turn has no time - "[] Name:" breaks the dialog parser.
    const spkMap = sanitizeSpeakerMap(ai.speakerMap);
    turns.forEach((tn) => { if (spkMap[tn.speaker]) tn.speaker = spkMap[tn.speaker]; });
    const finalText = turns.map((t) => `${t.t ? `[${t.t}] ` : ""}${t.speaker || "Speaker"}: ${t.text || ""}`).join("\n").trim();

    // Talk-time + WPM per speaker from the renamed turns. A turn's spoken seconds = gap to the next
    // turn's start (t = "mm:ss"/"h:mm:ss"/bare seconds), capped so trailing silence can't inflate
    // one speaker's time and crater their wpm. Fills the Talking Pace / per-speaker wpm cards.
    const parseT = (t) => {
      if (t == null) return null;
      const s = String(t).trim();
      if (/^\d+(\.\d+)?$/.test(s)) return parseFloat(s);
      const m = s.match(/^(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/);
      return m ? (m[1] ? +m[1] * 3600 : 0) + +m[2] * 60 + parseFloat(m[3]) : null;
    };
    const starts = turns.map((t) => parseT(t.t));
    const meetingSec = body.durationMin ? body.durationMin * 60 : null;
    const haveTimes = starts.some((x) => x != null);
    const byName = Object.create(null);
    turns.forEach((t, i) => {
      const n = t.speaker || "Speaker";
      const w = (t.text || "").split(/\s+/).filter(Boolean).length;
      const rec = (byName[n] = byName[n] || { name: n, words: 0, secs: 0 });
      rec.words += w;
      const st = starts[i];
      if (st == null || !w) return;
      let nx = null;
      for (let j = i + 1; j < turns.length; j++) { if (starts[j] != null) { nx = starts[j]; break; } }
      if (nx == null && meetingSec) nx = meetingSec;
      let dur = (nx != null && nx > st) ? nx - st : 0;
      const maxDur = Math.max(1, w / 1.8), minDur = Math.max(0.3, w / 5);
      if (!dur || dur > maxDur) dur = maxDur; else if (dur < minDur) dur = minDur;
      rec.secs += dur;
    });
    const totalW = Object.values(byName).reduce((a, b) => a + b.words, 0) || 1;
    const totalSecs = Object.values(byName).reduce((a, b) => a + b.secs, 0);
    // Meeting-average pace FLOOR so EVERY speaker who spoke gets a real WPM (never 0): measured
    // speech time when we have it, else the meeting duration, else a normal default, clamped 60-260.
    const fallbackWpm = Math.min(260, Math.max(60,
      totalSecs > 5 ? Math.round(totalW / (totalSecs / 60))
      : (body.durationMin ? Math.round(totalW / body.durationMin) : 140)));
    const aiParts = Object.create(null); (Array.isArray(ai.participants) ? ai.participants : []).forEach((p) => { if (p && typeof p.name === "string") aiParts[p.name.toLowerCase()] = p; });
    const participants = Object.values(byName).map((s) => {
      const x = aiParts[s.name.toLowerCase()] || {};
      const min = s.secs / 60;
      const wpm = min > 0.1 ? Math.round(s.words / min) : (s.words > 0 ? fallbackWpm : 0);
      return { name: s.name, role: x.role || "Participant", talkPct: Math.round((s.words / totalW) * 100), wpm, sentiment: x.sentiment || "Neutral", isHost: !!x.isHost };
    });
    const sc = ai.scores || {};

    const reportRow = {
      meeting_id: meeting.id, user_id: uid,
      summary: ai.summary || "", action_items: ai.actionItems || [], next_steps: ai.nextSteps || [],
      key_questions: ai.keyQuestions || [], topics: ai.topics || [], chapters: ai.chapters || [],
      highlights: ai.highlights || [], coaching: { ...(ai.coaching || {}), pitch: ai.pitchAnalysis || null }, participants,
      sentiment_timeline: ai.sentimentTimeline || [], sentiment_label: ai.sentimentLabel || "Neutral",
      transcript: finalText, scores: { overall: sc.overall || 0, engagement: sc.engagement || 0, sentiment: sc.sentiment || 0, balance: sc.balance || 0, clarity: sc.clarity || 0, charisma: sc.charisma || 0 },
      read_score: sc.overall || 0, category: ai.category || null, report_version: ANALYSIS_VERSION,
    };
    const patch = { status: "done", end_time: new Date().toISOString(), status_synced_at: new Date().toISOString(), participants: participants.map((p) => p.name), capture_mode: "media_api" };
    if (body.durationMin) patch.duration_min = body.durationMin;
    if (body.recordingUrl) patch.recording_url = body.recordingUrl;
    if (body.calendarEventId) patch.calendar_event_id = body.calendarEventId;
    await saveMediaReport(uid,meeting.id,reportRow,patch);

    // Auto-recap email the moment the report lands - same behavior as the bot path.
    await notifyParticipants({ ...meeting, ...patch, id: meeting.id }, ai, reportRow);

    res.status(200).json({ ok: true, meeting_id: meeting.id });
  } catch (e) {
    return sendAIError(res,e);
  }
}
