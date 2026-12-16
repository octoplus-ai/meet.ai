// Who may READ a meeting. The one rule every read path shares (company meetings list/detail, report, transcript,
// media): the owner; an admin of the owner's company; or, in manual folder mode, a member of a team assigned to
// a folder the meeting is filed in. Viewers and the owner must belong to the same company. Editing stays with
// the owner (and folder changes with company admins): see api/meeting-folder.js. Share links (shared-report,
// share tokens) keep their own rules and are not part of this.
import { sb } from './supa.js';
import { ORG_FIELDS } from './org.js';
import { normalizeSettings, isOrgAdmin, canDownload, folderVisibleTo, meetingFolderNames, foldersFor, externalSharingAllowed } from './org-settings.js';
import { isCompanyRecipient } from './recap-prefs.js';
import { parseCookies } from './session.js';

const enc = encodeURIComponent;
const fail = (status, error) => Object.assign(new Error(error), { status, code: error });

// Compare-and-set on the settings jsonb: a concurrent admin edit is never lost.
export async function updateSettings(orgId, change, { database = sb } = {}) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const org = (await database(`organizations?id=eq.${enc(orgId)}&select=id,settings`))?.[0];
    if (!org) throw fail(404, 'not_found');
    const prior = org.settings && typeof org.settings === 'object' ? org.settings : {};
    const next = normalizeSettings(change(normalizeSettings(prior)));
    const saved = await database(`organizations?id=eq.${enc(org.id)}&settings=eq.${enc(JSON.stringify(prior))}`, { method: 'PATCH', prefer: 'return=representation', body: { settings: next, updated_at: new Date().toISOString() } });
    if (saved?.length) return next;
  }
  throw fail(409, 'busy_try_again');
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const USER_FIELDS = 'id,email,name,picture,org_id,org_role';
export const ORG_SELECT = `${ORG_FIELDS},settings`;

// Pure. 'owner' | 'admin' | 'team' | null.
export function meetingAccess({ viewer, meeting, owner, org }) {
  if (!viewer?.id || !meeting?.user_id) return null;
  if (meeting.user_id === viewer.id) return 'owner';
  if (!org?.id || !owner?.id || owner.id !== meeting.user_id || owner.org_id !== org.id || viewer.org_id !== org.id) return null;
  if (isOrgAdmin(org, viewer)) return 'admin';
  const settings = normalizeSettings(org.settings);
  if (settings.folderMode === 'manual' && meetingFolderNames(meeting).some((name) => folderVisibleTo(settings, name, viewer.email))) return 'team';
  return null;
}

export async function loadOrg(orgId, { database = sb } = {}) {
  if (!UUID.test(orgId || '')) return null;
  return (await database(`organizations?id=eq.${enc(orgId)}&select=${ORG_SELECT}`))?.[0] || null;
}
export async function loadUser(userId, { database = sb } = {}) {
  if (!UUID.test(userId || '')) return null;
  return (await database(`app_users?id=eq.${enc(userId)}&select=${USER_FIELDS}`))?.[0] || null;
}

// The signed-in user (cookie session) with the org fields, or null.
export async function sessionViewer(req, { database = sb } = {}) {
  const token = parseCookies(req).om_session;
  if (!token) return null;
  const s = (await database(`sessions?token=eq.${enc(token)}&expires_at=gt.${enc(new Date().toISOString())}&select=user_id&limit=1`))?.[0];
  return s ? loadUser(s.user_id, { database }) : null;
}

// The meeting if `viewer` may read it: { meeting, access, owner, org } or null. `filter` narrows the row
// (e.g. '&capture_mode=eq.inhouse_bot'); `select` may embed reports.
export async function accessibleMeeting(viewer, meetingId, { database = sb, select = '*', filter = '' } = {}) {
  if (!viewer?.id || !UUID.test(meetingId || '')) return null;
  const meeting = (await database(`meetings?id=eq.${enc(meetingId)}${filter}&select=${select}&limit=1`))?.[0];
  if (!meeting) return null;
  if (meeting.user_id === viewer.id) return { meeting, access: 'owner', owner: viewer, org: null };
  if (!viewer.org_id) return null;
  const owner = await loadUser(meeting.user_id, { database });
  if (!owner || owner.org_id !== viewer.org_id) return null;
  const org = await loadOrg(viewer.org_id, { database });
  const access = meetingAccess({ viewer, meeting, owner, org });
  return access ? { meeting, access, owner, org } : null;
}

// Download permission for whoever reads through `auth` ({ access, meeting, owner?, org? } from accessibleMeeting or
// authorizeLegacyMedia). Company admins: always. Team readers: their own company permission. The owner and
// share-link readers: the owner's (a share link never gives more than the owner has). No company: allowed.
export async function downloadAllowed(auth, viewer, { database = sb } = {}) {
  if (!auth?.meeting) return false;
  if (auth.access === 'admin') return true;
  const person = auth.access === 'team' ? viewer
    : (auth.owner?.id === auth.meeting.user_id ? auth.owner : await loadUser(auth.meeting.user_id, { database }));
  if (!person) return false;
  if (!person.org_id) return true;
  const org = auth.org && auth.org.id === person.org_id ? auth.org : await loadOrg(person.org_id, { database });
  return canDownload(org, person);
}

// Sharing a meeting owned by `ownerId` with people by email or by public link. When the owner's company turned
// off sharing outside the company (Administración > Políticas), only company addresses may be added and the
// public link stays off. Applies to the owner and to Editor share links alike.
export async function ownerSharePolicy(ownerId, { database = sb } = {}) {
  const owner = await loadUser(ownerId, { database });
  if (!owner?.org_id) return { externalAllowed: true, outside: () => [] };
  const org = await loadOrg(owner.org_id, { database });
  const externalAllowed = externalSharingAllowed(org);
  return { externalAllowed, outside: (emails) => (externalAllowed ? [] : emails.filter((e) => !isCompanyRecipient(owner.email, e, org?.domains))) };
}

const inList = (values) => `(${values.map((v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')})`;
const LIST_KEYS = ['id', 'user_id', 'title', 'start_time', 'end_time', 'duration_min', 'status', 'folder', 'folders', 'source', 'platform', 'capture_mode'];
const LIST_FIELDS = `${LIST_KEYS.join(',')},stage_info,reports(category)`;

// Company meetings this viewer may read, besides their own list: admins get every member's; team members (manual
// folder mode) get those filed in their teams' folders. Optional filters: userId, folder. Light rows only.
export async function listOrgMeetings(viewer, { database = sb, userId = null, folder = null, limit = 300 } = {}) {
  const empty = { meetings: [], members: [], admin: false, folders: [] };
  if (!viewer?.org_id) return empty;
  const org = await loadOrg(viewer.org_id, { database });
  if (!org) return empty;
  const admin = isOrgAdmin(org, viewer);
  const settings = normalizeSettings(org.settings);
  const folders = foldersFor(settings, viewer.email, admin).map((f) => f.name);
  const members = (await database(`app_users?org_id=eq.${enc(org.id)}&select=${USER_FIELDS}&order=email.asc`)) || [];
  let ids = members.map((m) => m.id).filter((id) => UUID.test(id || ''));
  if (userId) ids = UUID.test(userId) ? ids.filter((id) => id === userId) : [];
  let folderFilter = '';
  if (folder) {
    const name = String(folder).trim().slice(0, 60);
    if (!admin && !folders.some((f) => f.toLowerCase() === name.toLowerCase())) return { ...empty, admin, members: [], folders };
    folderFilter = `&folder=eq.${enc(name)}`;
  } else if (!admin) {
    if (settings.folderMode !== 'manual' || !folders.length) return { ...empty, folders };
    folderFilter = `&folder=in.${enc(inList(folders))}`;
  }
  if (!ids.length) return { meetings: [], members: admin ? members : [], admin, folders };
  const rows = (await database(`meetings?user_id=in.(${ids.join(',')})&status=neq.skipped${folderFilter}&select=${LIST_FIELDS}&order=start_time.desc.nullslast&limit=${Math.max(1, Math.min(limit, 500))}`)) || [];
  const byId = new Map(members.map((m) => [m.id, m]));
  const meetings = rows.filter((row) => !row.stage_info?.deletion).filter((row) => meetingAccess({ viewer, meeting: row, owner: byId.get(row.user_id), org }))
    .map((row) => {
      const owner = byId.get(row.user_id) || {};
      const report = Array.isArray(row.reports) ? row.reports[0] : row.reports;
      // Light rows, named fields only (never share tokens or report content).
      const light = Object.fromEntries(LIST_KEYS.map((k) => [k, row[k] ?? null]));
      return { ...light, category: report?.category || null, owner: { id: owner.id, name: owner.name || '', email: owner.email || '' }, mine: row.user_id === viewer.id };
    });
  return { meetings, members: admin ? members.map(({ id, email, name, picture }) => ({ id, email, name, picture })) : [], admin, folders };
}
