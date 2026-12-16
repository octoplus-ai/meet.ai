// Set (or clear) the folder of a meeting: manual override of the AI auto-classification.
// The owner files their own meetings; a company admin may file any member's meeting (Administración).
// In the company's manual folder mode (organizations.settings.folderMode = 'manual') a meeting goes in at most one
// company folder: the owner picks from the folders of their teams, an admin from all of them.
import { sb } from "./lib/supa.js";
import { sessionViewer, accessibleMeeting, loadOrg } from "./lib/org-access.js";
import { normalizeSettings, foldersFor, isOrgAdmin } from "./lib/org-settings.js";

const enc = encodeURIComponent;

export function createMeetingFolderHandler({ database = sb } = {}) {
  return async function handler(req, res) {
    if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
    try {
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
      const viewer = await sessionViewer(req, { database });
      if (!viewer) return res.status(401).json({ error: "not authenticated" });
      if (!body.meetingId) return res.status(400).json({ error: "no meetingId" });
      const auth = await accessibleMeeting(viewer, String(body.meetingId), { database, select: "id,user_id,folder,folders,status" });
      if (!auth) return res.status(404).json({ error: "not_found" });
      if (auth.access !== "owner" && auth.access !== "admin") return res.status(403).json({ error: "owner_only" });
      let folders = Array.isArray(body.folders)
        ? [...new Set(body.folders.map((f) => String(f).trim()).filter(Boolean).map((f) => f.slice(0, 60)))]
        : (typeof body.folder === "string" && body.folder.trim() ? [body.folder.trim().slice(0, 60)] : []);
      const org = auth.org || (viewer.org_id ? await loadOrg(viewer.org_id, { database }) : null);
      const settings = org ? normalizeSettings(org.settings) : null;
      if (settings?.folderMode === "manual") {
        const allowed = foldersFor(settings, viewer.email, isOrgAdmin(org, viewer));
        if (folders.length > 1) return res.status(400).json({ error: "one_folder_only" });
        if (folders.length) {
          const match = allowed.find((f) => f.name.toLowerCase() === folders[0].toLowerCase());
          if (!match) return res.status(403).json({ error: "folder_not_allowed" });
          folders = [match.name];
        }
      }
      await database(`meetings?id=eq.${enc(auth.meeting.id)}&user_id=eq.${enc(auth.meeting.user_id)}`, { method: "PATCH", body: { folders, folder: folders[0] || null } });
      res.status(200).json({ ok: true, folders });
    } catch (e) {
      res.status(500).json({ error: "unavailable" });
    }
  };
}

export default createMeetingFolderHandler();
