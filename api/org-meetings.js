// Company meetings beyond your own (api/lib/org-access.js decides who reads what):
// GET                       -> { meetings, members, admin, folders }  (admins: every member; teams: their folders)
//     ?user=<id>&folder=<n> -> filtered list
// GET ?id=<meetingId>       -> { meeting, access, owner, canDownload } read-only, same shape as /api/meetings rows
// Share tokens and the per-person share list are never returned: they are the owner's to hand out.
import { sb } from './lib/supa.js';
import { sessionViewer, accessibleMeeting, listOrgMeetings, downloadAllowed, UUID } from './lib/org-access.js';
import { serializeRtmsMedia } from './lib/rtms-media.js';
import { serializeLegacyMedia } from './lib/legacy-media.js';
import { isRtmsDeleting } from './lib/share.js';

export function readOnlyMeeting(row, access) {
  const { share_token, shares, bot_id, ...rest } = row;
  rest.reports = rest.reports ? (Array.isArray(rest.reports) ? rest.reports : [rest.reports]) : [];
  const out = serializeLegacyMedia(serializeRtmsMedia(rest));
  if (access !== 'owner' && access !== 'admin') out.drive_link = null; // team readers may have no Drive access
  // The Drive export details (file id, failed shares, attempts) are the owner's: admins and teams never get them.
  if (access !== 'owner' && out.stage_info?.driveExport) { const { driveExport, ...stage } = out.stage_info; out.stage_info = stage; }
  return { ...out, shares: [], link_access: 'restricted' };
}

export function createOrgMeetingsHandler({ database = sb } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    if (req.method !== 'GET') return res.status(405).json({ error: 'GET only' });
    try {
      const viewer = await sessionViewer(req, { database });
      if (!viewer) return res.status(401).json({ error: 'not authenticated' });
      const q = new URL(req.url, 'https://local').searchParams;
      const id = q.get('id');
      if (id) {
        if (!UUID.test(id)) return res.status(400).json({ error: 'invalid_id' });
        const auth = await accessibleMeeting(viewer, id, { database, select: '*,reports(*)' });
        if (!auth || auth.meeting.status === 'skipped' || isRtmsDeleting(auth.meeting) || auth.meeting.stage_info?.deletion) return res.status(404).json({ error: 'not_found' });
        return res.status(200).json({
          meeting: readOnlyMeeting(auth.meeting, auth.access), access: auth.access,
          owner: { name: auth.owner?.name || '', email: auth.owner?.email || '' },
          canDownload: await downloadAllowed(auth, viewer, { database }),
        });
      }
      const result = await listOrgMeetings(viewer, { database, userId: q.get('user') || null, folder: q.get('folder') || null });
      return res.status(200).json(result);
    } catch (e) {
      console.error('[org-meetings]', e?.message || 'error');
      return res.status(500).json({ error: 'unavailable' });
    }
  };
}

export default createOrgMeetingsHandler();
