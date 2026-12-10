// Internal admin (APP_INTERNAL_EMAILS only): can the app delete recording files in R2, and is anything stuck?
// Deletes and lists random keys that never existed, so no recording is touched.
// GET -> { ok, delete: <R2 status>, list: <R2 status>, pending: <queued purges>, failing: <purges with errors>,
//          overdue: <purges pending for more than 7 days>, oldest: <created_at of the oldest pending purge | null> }
import { sb } from "../lib/supa.js";
import { currentUser } from "../lib/session.js";
import { isInternalAccount } from "../lib/internal-plan.js";
import { probeMediaStorage, OVERDUE_MS } from "../lib/media-purge.js";

export function createStorageCheckHandler({ database = sb, getUser = currentUser, probe = probeMediaStorage, now = Date.now } = {}) {
  return async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store");
    try {
      if (req.method !== "GET") return res.status(405).json({ error: "GET only" });
      const user = await getUser(req);
      if (!user) return res.status(401).json({ error: "not authenticated" });
      if (!isInternalAccount(user)) return res.status(403).json({ error: "forbidden" });
      const [result, queue] = await Promise.all([probe(), database("media_purges?select=attempts,created_at&order=created_at.asc&limit=1000")]);
      const rows = queue || [], at = now();
      return res.status(200).json({
        ...result, pending: rows.length, failing: rows.filter((r) => r.attempts > 0).length,
        overdue: rows.filter((r) => at - Date.parse(r.created_at) >= OVERDUE_MS).length, oldest: rows[0]?.created_at || null,
      });
    } catch (e) {
      return res.status(e?.status === 503 ? 503 : 500).json({ error: e?.status === 503 ? "storage_not_configured" : "storage_check_failed" });
    }
  };
}

export default createStorageCheckHandler();
