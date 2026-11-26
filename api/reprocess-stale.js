// Re-analyzes the signed-in user's DONE meetings whose report_version is behind the
// current ANALYSIS_VERSION — using each meeting's ALREADY-STORED transcript (no Recall
// call). This makes every past meeting reflect the latest analysis improvements
// (timestamps, chapter points, charisma, language, term fixes…) WITHOUT re-recording.
// Explicit operation only; historical reports are not regenerated on page load.
import { sb } from "./lib/supa.js";
import { sessionUserId } from "./lib/session.js";
import { reanalyzeStored, ANALYSIS_VERSION } from "./lib/process.js";
import { AIError, sendAIError } from "./lib/ai.js";
import { LimitError } from "./lib/ai-budget.js";

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  res.setHeader("Cache-Control", "no-store");
  try {
    const uid = await sessionUserId(req);
    if (!uid) return res.status(401).json({ error: "not authenticated" });
    if (!process.env.ANTHROPIC_API_KEY) throw new AIError(503, "ai_not_configured", "El servicio de IA no está configurado en este ambiente.");

    // attendees included: reanalyzeStored uses the calendar invitees as real-name hints
    // for the Speaker A/B -> person mapping.
    const rows = await sb(`meetings?user_id=eq.${uid}&status=eq.done&select=id,user_id,status,stage_info,title,attendees,reports(report_version)&order=created_at.desc`);
    const stale = rows.filter((m) => {
      const rep = Array.isArray(m.reports) ? m.reports[0] : m.reports;
      return rep && (rep.report_version || 0) < ANALYSIS_VERSION;
    });
    // One bounded provider call within the function's 60-second budget.
    const batch = stale.slice(0, 1);
    let updated = 0;
    const errors = [];
    for (const m of batch) {
      try { if ((await reanalyzeStored(m)).ok) updated++; }
      catch (e) { errors.push({ id: m.id, error: e instanceof AIError || e instanceof LimitError ? e.code : "generation_unavailable" }); }
    }
    res.status(200).json({ updated, remaining: Math.max(0, stale.length - updated), version: ANALYSIS_VERSION, errors });
  } catch (e) {
    return sendAIError(res, e);
  }
}
