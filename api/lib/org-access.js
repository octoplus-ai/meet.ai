// Who may READ a meeting. The one rule every read path shares (company meetings list/detail, report, transcript,
// media): the owner; an admin of the owner's company; or, in manual folder mode, a member of a team assigned to
// the company folder the meeting is filed in (meetings.org_folder_id; never the personal folder/folders).
// Viewers and the owner must belong to the same company. Editing stays with
// the owner (and folder changes with company admins): see api/meeting-folder.js. Share links (shared-report,
// share tokens) keep their own rules and are not part of this.
import { sb, withoutColumn, chunks } from './supa.js';
import { ORG_FIELDS } from './org.js';
import { normalizeSettings, settingsForWrite, isOrgAdmin, canDownload, folderVisibleTo, meetingFolderId, foldersFor, externalSharingAllowed, publicLinksAllowed } from './org-settings.js';
import { isCompanyRecipient } from './recap-prefs.js';
import { parseCookies } from './session.js';

const enc = encodeURIComponent;
const fail = (status, error) => Object.assign(new Error(error), { status, code: error });

// Compare-and-set on organizations.settings_version: a concurrent admin edit is never lost. A change that would
// pass a cap (teams, folders, members of a team, overrides, removed people) is refused with 400, never truncated.
export async function updateSettings(orgId, change, { database = sb } = {}) {
  if (!UUID.test(orgId || '')) throw fail(404, 'not_found');
  for (let attempt = 0; attempt < 3; attempt++) {
    const org = (await database(`organizations?id=eq.${enc(orgId)}&select=id,settings,settings_version`))?.[0];
    if (!org) throw fail(404, 'not_found');
    const version = Number.isSafeInteger(org.settings_version) ? org.settings_version : 0;
    const { settings: next, error } = settingsForWrite(change(normalizeSettings(org.settings, { limits: null })));
    if (error) throw fail(400, error);
    const saved = await database(`organizations?id=eq.${enc(org.id)}&settings_version=eq.${version}`, { method: 'PATCH', prefer: 'return=representation', body: { settings: next, settings_version: version + 1, updated_at: new Date().toISOString() } });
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
  if (settings.folderMode === 'manual' && folderVisibleTo(settings, meetingFolderId(meeting), viewer.email)) return 'team';
  return null;
}

export async function loadOrg(orgId, { database = sb } = {}) {
  if (!UUID.test(orgId || '')) return null;
  // Before the settings migration: the company without settings ({}), never a failed request.
  const rows = await withoutColumn(() => database(`organizations?id=eq.${enc(orgId)}&select=${ORG_SELECT}`), () => database(`organizations?id=eq.${enc(orgId)}&select=${ORG_FIELDS}`));
  return rows?.[0] || null;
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
// `loaded` ({ owner, org }) skips the lookups when the caller already has them.
export async function ownerSharePolicy(ownerId, { database = sb, loaded = null } = {}) {
  const owner = loaded?.owner?.id === ownerId ? loaded.owner : await loadUser(ownerId, { database });
  if (!owner?.org_id) return { externalAllowed: true, publicLinksAllowed: true, outside: () => [] };
  const org = loaded?.org?.id === owner.org_id ? loaded.org : await loadOrg(owner.org_id, { database });
  const externalAllowed = externalSharingAllowed(org);
  const publicLinksOk = publicLinksAllowed(org);
  return { externalAllowed, publicLinksAllowed: publicLinksOk, outside: (emails) => (externalAllowed ? [] : emails.filter((e) => !isCompanyRecipient(owner.email, e, org?.domains))) };
}

const LIST_KEYS = ['id', 'user_id', 'title', 'start_time', 'end_time', 'duration_min', 'status', 'folder', 'folders', 'org_folder_id', 'source', 'platform', 'capture_mode'];
const listFields = (keys) => `${keys.join(',')},stage_info,reports(category)`;

// Company meetings this viewer may read, besides their own list: admins get every member's; team members (manual
// folder mode) get those filed in their teams' company folders (org_folder_id). Optional filters: userId, folder
// (a company folder id). Light rows only, with folder_name for the company folder.
export async function listOrgMeetings(viewer, { database = sb, userId = null, folder = null, limit = 300 } = {}) {
  const empty = { meetings: [], members: [], admin: false, folders: [] };
  if (!viewer?.org_id) return empty;
  const org = await loadOrg(viewer.org_id, { database });
  if (!org) return empty;
  const admin = isOrgAdmin(org, viewer);
  const settings = normalizeSettings(org.settings);
  const manual = settings.folderMode === 'manual';
  const mine = foldersFor(settings, viewer.email, admin);
  const folders = manual ? mine.map(({ id, name }) => ({ id, name })) : [];
  const members = (await database(`app_users?org_id=eq.${enc(org.id)}&select=${USER_FIELDS}&order=email.asc`)) || [];
  let ids = members.map((m) => m.id).filter((id) => UUID.test(id || ''));
  if (userId) ids = UUID.test(userId) ? ids.filter((id) => id === userId) : [];
  let folderIds = null; // null: no folder filter (admins)
  if (folder) {
    if (!manual || !mine.some((f) => f.id === folder)) return { ...empty, admin, folders };
    folderIds = [folder];
  } else if (!admin) {
    if (!manual || !mine.length) return { ...empty, folders };
    folderIds = mine.map((f) => f.id);
  }
  if (!ids.length) return { meetings: [], members: admin ? members : [], admin, folders };
  const cap = Math.max(1, Math.min(limit, 500));
  const folderFilter = folderIds ? `&org_folder_id=in.(${folderIds.map(enc).join(',')})` : '';
  const rows = [];
  for (const part of chunks(ids)) {
    const base = `meetings?user_id=in.(${part.join(',')})&status=neq.skipped`, tail = `&order=start_time.desc.nullslast&limit=${cap}`;
    // Before the org_folder_id migration nothing is filed in a company folder: admins still list everything.
    rows.push(...((await withoutColumn(
      () => database(`${base}${folderFilter}&select=${listFields(LIST_KEYS)}${tail}`),
      () => (folderIds ? [] : database(`${base}&select=${listFields(LIST_KEYS.filter((k) => k !== 'org_folder_id'))}${tail}`)),
    )) || []));
  }
  rows.sort((a, b) => String(b.start_time || '').localeCompare(String(a.start_time || '')));
  const byId = new Map(members.map((m) => [m.id, m]));
  const names = new Map(settings.folders.map((f) => [f.id, f.name]));
  const meetings = rows.filter((row) => !row.stage_info?.deletion).filter((row) => meetingAccess({ viewer, meeting: row, owner: byId.get(row.user_id), org }))
    .slice(0, cap)
    .map((row) => {
      const owner = byId.get(row.user_id) || {};
      const report = Array.isArray(row.reports) ? row.reports[0] : row.reports;
      // Light rows, named fields only (never share tokens or report content).
      const light = Object.fromEntries(LIST_KEYS.map((k) => [k, row[k] ?? null]));
      const folderId = manual ? meetingFolderId(row) : null;
      return { ...light, org_folder_id: folderId, folder_name: folderId ? names.get(folderId) || null : null, category: report?.category || null, owner: { id: owner.id, name: owner.name || '', email: owner.email || '' }, mine: row.user_id === viewer.id };
    });
  return { meetings, members: admin ? members.map(({ id, email, name, picture }) => ({ id, email, name, picture })) : [], admin, folders };
}
