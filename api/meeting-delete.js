// Delete a meeting and its report (from the reports list "⋯ → Delete Report").
import { sb } from "./lib/supa.js";
import { parseCookies } from "./lib/session.js";
import { requestRtmsDeletion } from './lib/rtms-cleanup.js';
import { requireZoomMutation } from './lib/zoom-security.js';
import { adoptPrimary } from './lib/org-meetings.js';
import { queueMediaPurge, drainMediaPurges } from './lib/media-purge.js';

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const t = parseCookies(req).om_session;
    const s = await sb(`sessions?token=eq.${encodeURIComponent(t || "")}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&select=user_id`);
    if (!s.length) return res.status(401).json({ error: "not authenticated" });
    const uid = s[0].user_id;
    if (!body.meetingId) return res.status(400).json({ error: "no meetingId" });
    const id = encodeURIComponent(body.meetingId);
    // Verify ownership before deleting.
    const own = await sb(`meetings?id=eq.${id}&user_id=eq.${uid}&select=id,user_id,status,capture_mode,stage_info,cover_url`);
    if (!own.length) return res.status(404).json({ error: "not found" });
    // An unfinished company notetaker meeting that colleagues follow moves to one of them (the bot keeps
    // recording for the others); it simply leaves this user's list.
    if (own[0].capture_mode === 'inhouse_bot' && await adoptPrimary(own[0])) return res.status(200).json({ ok: true });
    if (own[0].capture_mode === 'zoom_rtms') {
      requireZoomMutation(req);
      const result = await requestRtmsDeletion(uid, own[0].id);
      if (result.pending) return res.status(202).json(result);
      // Only this authenticated user request executes the original DB delete,
      // after physical cleanup. Cron merely purges media and records its receipt.
    }
    // Queue every stored file of the meeting (R2 recordings and derived files, legacy cover) before the row
    // goes, so a failure in between cannot strand them; failures retry from the cron (media-purge.js).
    const purges = await queueMediaPurge(own, 'meeting_deleted');
    await sb(`reports?meeting_id=eq.${id}`, { method: "DELETE" });
    await sb(`meetings?id=eq.${id}&user_id=eq.${uid}`, { method: "DELETE" });
    await drainMediaPurges({ ids: purges.map((p) => p.id), budgetMs: 15000 }).catch(() => {});
    res.status(200).json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
}
