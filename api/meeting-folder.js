// Set (or clear) the folder of a meeting: manual override of the AI auto-classification.
// The owner files their own meetings; a company admin may file any member's meeting (Administración).
// In the company's manual folder mode (organizations.settings.folderMode = 'manual') a meeting goes in at most one
// company folder, stored as meetings.org_folder_id ({ meetingId, folderId }, or folders: [name] from older
// clients): the owner picks from the folders of their teams, an admin from all of them. That id is what gives
// the folder's teams read access; the personal folder/folders columns never do.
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
      const where = `meetings?id=eq.${enc(auth.meeting.id)}&user_id=eq.${enc(auth.meeting.user_id)}`;
      const org = auth.org || (viewer.org_id ? await loadOrg(viewer.org_id, { database }) : null);
      const settings = org ? normalizeSettings(org.settings) : null;
      if (settings?.folderMode === "manual") {
        const allowed = foldersFor(settings, viewer.email, isOrgAdmin(org, viewer));
        let wanted = null; // null: unfiled; false: not one of this person's folders
        if (body.folderId !== undefined) {
          if (body.folderId !== null && typeof body.folderId !== "string") return res.status(400).json({ error: "invalid_folder" });
          wanted = body.folderId ? allowed.find((f) => f.id === body.folderId) || false : null;
        } else {
          const names = (Array.isArray(body.folders) ? body.folders : [body.folder]).filter((f) => typeof f === "string" && f.trim());
          if (names.length > 1) return res.status(400).json({ error: "one_folder_only" });
          wanted = names.length ? allowed.find((f) => f.name.toLowerCase() === names[0].trim().toLowerCase()) || false : null;
        }
        if (wanted === false) return res.status(403).json({ error: "folder_not_allowed" });
        await database(where, { method: "PATCH", body: { org_folder_id: wanted?.id || null } });
        return res.status(200).json({ ok: true, folderId: wanted?.id || null, folderName: wanted?.name || null });
      }
      const folders = Array.isArray(body.folders)
        ? [...new Set(body.folders.map((f) => String(f).trim()).filter(Boolean).map((f) => f.slice(0, 60)))]
        : (typeof body.folder === "string" && body.folder.trim() ? [body.folder.trim().slice(0, 60)] : []);
      await database(where, { method: "PATCH", body: { folders, folder: folders[0] || null } });
      res.status(200).json({ ok: true, folders });
    } catch (e) {
      res.status(500).json({ error: "unavailable" });
    }
  };
}

export default createMeetingFolderHandler();
