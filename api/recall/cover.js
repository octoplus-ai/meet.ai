// Store a real meeting frame (captured client-side from the video) as the report's cover, so
// share/recap emails can show the actual recording still instead of a generic gradient.
// POST { botId, image: dataURL }. Owner session only. Idempotent (skips if a cover exists).
import { sb } from "../lib/supa.js";
import { sessionUserId } from "../lib/session.js";
import { isMediaDeleted, putPrivateMedia, mediaAccessUrl, mediaError } from "../lib/media.js";

const enc = encodeURIComponent;

export default async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const botId = String(body.botId || "");
    if (!botId) return res.status(400).json({ error: "no botId" });

    const uid = await sessionUserId(req);
    if (!uid) return res.status(401).json({ error: "not authenticated" });
    const m = await sb(`meetings?bot_id=eq.${enc(botId)}&user_id=eq.${uid}&select=id,user_id,status,stage_info,cover_url`);
    if (!m.length) return res.status(404).json({ error: "not found" });
    if (isMediaDeleted(m[0])) return res.status(409).json({ error: "deletion_pending" });
    if (m[0].cover_url) return res.status(200).json({ ok: true, url: mediaAccessUrl(m[0].id, "cover"), skipped: true });

    const b64 = String(body.image || "").replace(/^data:image\/\w+;base64,/, "");
    const bytes = Buffer.from(b64, "base64");
    if (!bytes.length || bytes.length > 800000) return res.status(400).json({ error: "bad image" });

    const reference = await putPrivateMedia(m[0], "cover", bytes, "image/jpeg");
    await sb(`meetings?id=eq.${m[0].id}`, { method: "PATCH", body: { cover_url: reference } });
    res.status(200).json({ ok: true, url: mediaAccessUrl(m[0].id, "cover") });
  } catch (e) {
    return mediaError(res, e);
  }
}
