// Import transcripts into the same owner-scoped meeting/report tables used by recorded meetings.
import { createHash } from "node:crypto";
import { sb } from "./lib/supa.js";
import { sessionUserId } from "./lib/session.js";
import { AIError, parseBody, rateLimit, sendAIError } from "./lib/ai.js";
import { analyzeTranscript, ANALYSIS_VERSION, normalizeStoredTranscript, sanitizeSpeakerMap } from "./lib/process.js";
import { saveMediaReport } from "./lib/report-delivery.js";

export const config = { maxDuration: 60 };
const enc = encodeURIComponent;

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });
  let meetingId, uid, claimed = false;
  try {
    uid = await sessionUserId(req);
    if (!uid) throw new AIError(401, "not_authenticated", "Iniciá sesión para importar una transcripción.");
    const body = parseBody(req);
    const text = typeof body.transcript === "string" ? body.transcript.trim() : "";
    const title = typeof body.title === "string" ? body.title.trim().slice(0, 250) : "Transcripción importada";
    if (!text || text.length > 250000) throw new AIError(400, "invalid_transcript", "La transcripción debe contener entre 1 y 250.000 caracteres.");
    // Retries of the same source cannot create duplicate meetings or spend another generation after success.
    const hash = createHash("sha256").update(`${uid}\n${title}\n${text}`).digest("hex");
    meetingId = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
    const previous = (await sb(`meetings?id=eq.${meetingId}&user_id=eq.${enc(uid)}&select=id,status,status_synced_at,stage_info`))?.[0];
    if (previous?.status === "skipped" || previous?.stage_info?.deletion) throw new AIError(409, "meeting_deleted", "Esta reunión está eliminándose. Esperá a que termine antes de volver a importar.");
    if (previous?.status === "done") return res.status(200).json({ ok: true, meetingId, cached: true });
    if (previous?.status === "processing" && Date.now() - Date.parse(previous.status_synced_at || "") < 120000) throw new AIError(409, "import_in_progress", "Esta transcripción ya se está procesando. Esperá un momento.");
    if (!process.env.ANTHROPIC_API_KEY) throw new AIError(503, "ai_not_configured", "El servicio de IA no está configurado en este ambiente.");
    await rateLimit(uid, "transcript-import", 5);
    const now = new Date().toISOString();
    if (previous) {
      const filter = previous.status_synced_at ? `status_synced_at=eq.${enc(previous.status_synced_at)}` : "status_synced_at=is.null";
      const rows = await sb(`meetings?id=eq.${meetingId}&${filter}&select=id`, { method: "PATCH", body: { status: "processing", error: null, status_synced_at: now }, prefer: "return=representation" });
      if (!rows?.length) throw new AIError(409, "import_in_progress", "Esta transcripción ya se está procesando.");
    } else {
      try {
        await sb("meetings", { method: "POST", body: { id: meetingId, user_id: uid, title: title || "Transcripción importada", source: "Upload", status: "processing", capture_mode: "media_api", start_time: now, status_synced_at: now } });
      } catch (e) {
        if (/23505|duplicate/i.test(String(e.message))) throw new AIError(409, "import_in_progress", "Esta transcripción ya se está procesando.");
        throw e;
      }
    }
    claimed = true;
    // Persist the source before the provider call, so a provider failure cannot lose the upload.
    await saveMediaReport(uid,meetingId,{ transcript: text });
    const ai = await analyzeTranscript(text, title, []);
    if (typeof ai?.summary !== "string" || !ai.summary.trim()) throw new AIError(502, "report_parse_failed", "La IA no pudo completar el informe. Volvé a intentar.");
    const arr = (value) => Array.isArray(value) ? value : [];
    const participants = arr(ai.participants), scores = ai.scores || {};
    await saveMediaReport(uid,meetingId,{
      summary: ai.summary, transcript: normalizeStoredTranscript(text, sanitizeSpeakerMap(ai.speakerMap)),
      action_items: arr(ai.actionItems), next_steps: arr(ai.nextSteps), key_questions: arr(ai.keyQuestions), topics: arr(ai.topics),
      chapters: arr(ai.chapters), highlights: arr(ai.highlights), coaching: { ...(ai.coaching || {}), pitch: ai.pitchAnalysis || null }, participants,
      sentiment_timeline: arr(ai.sentimentTimeline), sentiment_label: ai.sentimentLabel || "Neutral", scores, read_score: scores.overall || 0,
      category: ai.category || null, report_version: ANALYSIS_VERSION,
    },{
      status: "done", error: null, end_time: now, status_synced_at: new Date().toISOString(), participants: participants.map((p) => p.name).filter(Boolean),
    });
    return res.status(200).json({ ok: true, meetingId, cached: false });
  } catch (e) {
    if (claimed) await saveMediaReport(uid,meetingId,null,{ status: "error", error: "La importación no se completó. Volvé a importar la misma transcripción para reintentar.", status_synced_at: new Date().toISOString() }).catch(() => {});
    return sendAIError(res, e);
  }
}
