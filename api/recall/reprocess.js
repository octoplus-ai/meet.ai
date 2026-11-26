// Re-generate the AI report for a meeting from its Recall recording.
// POST { meetingId } regenerates that meeting; POST {} reprocesses all the
// caller's meetings that have a bot but no/empty report. Auth-gated by session.
import { sb } from "../lib/supa.js";
import { sessionUserId } from "../lib/session.js";
import { processMeeting, reanalyzeStored } from "../lib/process.js";
import { AIError, sendAIError, parseBody } from "../lib/ai.js";
import { LimitError } from "../lib/ai-budget.js";

export default async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  try {
    const userId = await sessionUserId(req);
    if (!userId) return res.status(401).json({ error: "not authenticated" });

    const body = parseBody({ ...req, body: req.body || {} });
    let targets;
    if (body.meetingId) {
      targets = await sb(`meetings?id=eq.${encodeURIComponent(body.meetingId)}&user_id=eq.${userId}&select=*`);
    } else {
      targets = await sb(`meetings?user_id=eq.${userId}&bot_id=not.is.null&select=*&order=created_at.desc&limit=10`);
    }
    if (!targets.length) return res.status(404).json({ error: "no meeting found" });

    const results = [];
    for (const m of targets) {
      const storedCapture = ["inhouse_bot", "media_api", "transcript_import"].includes(m.capture_mode);
      if (!m.bot_id && !storedCapture) { results.push({ id: m.id, skipped: "no bot" }); continue; }
      try {
        const r = storedCapture ? await reanalyzeStored(m) : await processMeeting(m, { force: true });
        results.push({ id: m.id, title: m.title, ...r });
      } catch (e) {
        const known = e instanceof AIError || e instanceof LimitError;
        results.push({ id: m.id, error: known ? e.code : "generation_unavailable", message: known ? e.message : "No se pudo completar o guardar la generación. Volvé a intentar." });
      }
    }
    res.status(200).json({ ok: results.every((r) => !r.error), processed: results.filter((r) => r.ok).length, results });
  } catch (e) {
    return sendAIError(res, e);
  }
}
