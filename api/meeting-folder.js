// Set (or clear) the folder of a meeting — manual override of the AI auto-classification.
import { sb } from "./lib/supa.js";
import { sessionUserId } from "./lib/session.js";

export default async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const uid = await sessionUserId(req);
    if (!uid) return res.status(401).json({ error: "not authenticated" });
    if (!body.meetingId) return res.status(400).json({ error: "no meetingId" });
    const folders = Array.isArray(body.folders)
      ? [...new Set(body.folders.map((f) => String(f).trim()).filter(Boolean).map((f) => f.slice(0, 60)))]
      : (typeof body.folder === "string" && body.folder.trim() ? [body.folder.trim().slice(0, 60)] : []);
    await sb(`meetings?id=eq.${encodeURIComponent(body.meetingId)}&user_id=eq.${uid}`, { method: "PATCH", body: { folders, folder: folders[0] || null } });
    res.status(200).json({ ok: true, folders });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
}
