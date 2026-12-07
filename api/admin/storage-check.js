// Internal admin (APP_INTERNAL_EMAILS only): can the app delete recording files in R2?
// Deletes and lists random keys that never existed, so no recording is touched.
// GET -> { ok, delete: <R2 status>, list: <R2 status>, pending: <queued purges>, failing: <purges with errors> }
import { sb } from "../lib/supa.js";
import { currentUser } from "../lib/session.js";
import { isInternalAccount } from "../lib/internal-plan.js";
import { probeMediaStorage } from "../lib/media-purge.js";

export function createStorageCheckHandler({ database = sb, getUser = currentUser, probe = probeMediaStorage } = {}) {
  return async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store");
    try {
      if (req.method !== "GET") return res.status(405).json({ error: "GET only" });
      const user = await getUser(req);
      if (!user) return res.status(401).json({ error: "not authenticated" });
      if (!isInternalAccount(user)) return res.status(403).json({ error: "forbidden" });
      const [result, queue] = await Promise.all([probe(), database("media_purges?select=attempts&limit=1000")]);
      const rows = queue || [];
      return res.status(200).json({ ...result, pending: rows.length, failing: rows.filter((r) => r.attempts > 0).length });
    } catch (e) {
      return res.status(e?.status === 503 ? 503 : 500).json({ error: e?.status === 503 ? "storage_not_configured" : "storage_check_failed" });
    }
  };
}

export default createStorageCheckHandler();
