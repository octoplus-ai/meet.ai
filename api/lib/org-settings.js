// Company settings (organizations.settings jsonb), edited by the company's admins in Administración
// (api/org-admin.js). Pure functions only: every write goes through normalizeSettings, every reader uses the
// helpers below, so a malformed or older row never breaks a request.
//
//   downloadsDefault  members may download recordings/reports unless their own entry says otherwise (default OFF)
//   externalSharing   members may share outside the company (recaps, per-person invites, public links); default ON
//   folderMode        'ai' (folders from the AI meeting type, the historical behavior) or 'manual' (company list)
//   folders           [{ id, name, teams: [teamId] }]: the manual list; team members read meetings filed there
//                     (meetings.org_folder_id holds the folder id; the personal folder/folders columns never grant access)
//   teams             [{ id, name, members: [email] }]
//   members           { email: { download: bool } }: per-person overrides
//   removed           [email]: people an admin took out; they never re-join by domain
//   driveExport       { enabled, sharedDriveId, shareAttendees } (api/lib/drive-export.js validates it). The drive id
//                     is set by OctoMeet (internal /api/admin/orgs); company admins only switch enabled/shareAttendees.
//   captureMode       who records: 'bot' (default), 'hybrid' or 'extension' (api/lib/capture-mode.js)
//   hybridWaitMin     minutes the notetaker waits for a click on the extension icon in hybrid mode (1-10, default 2)
// Reads truncate to SETTINGS_LIMITS (a malformed row never breaks a request); writes use settingsForWrite, which
// refuses instead of dropping anything.
import { cleanText } from './org.js';
import { normalizeCaptureMode, normalizeWaitMin, DEFAULT_CAPTURE_MODE } from './capture-mode.js';

export const SETTINGS_LIMITS = { name: 60, teams: 50, folders: 100, teamMembers: 500, members: 2000, removed: 2000 };
const EMAIL = /^[a-z0-9._%+'-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const ID = /^[a-z]_[a-z0-9]{6,24}$/;

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const arr = (v) => (Array.isArray(v) ? v : []);
export const normEmail = (v) => { const e = String(v ?? '').trim().toLowerCase(); return EMAIL.test(e) && e.length <= 254 ? e : null; };
const emails = (list, max) => [...new Set(arr(list).map(normEmail).filter(Boolean))].slice(0, max);
const NO_LIMITS = Object.fromEntries(Object.keys(SETTINGS_LIMITS).map((k) => [k, k === 'name' ? SETTINGS_LIMITS.name : Infinity]));

export function newId(prefix) {
  const bytes = new Uint8Array(9);
  globalThis.crypto.getRandomValues(bytes);
  return `${prefix}_${[...bytes].map((b) => (b % 36).toString(36)).join('')}`;
}

// The canonical settings object. Unknown keys are dropped; ids are kept when valid (references stay stable),
// otherwise minted. Duplicate team/folder names (case-insensitive) keep the first one.
export function normalizeSettings(raw, { limits = SETTINGS_LIMITS } = {}) {
  const s = obj(raw), L = limits || NO_LIMITS;
  const teams = [], teamNames = new Set();
  for (const t of arr(s.teams)) {
    const name = cleanText(obj(t).name, L.name);
    if (name.length < 1 || teamNames.has(name.toLowerCase())) continue;
    teamNames.add(name.toLowerCase());
    teams.push({ id: ID.test(t.id || '') && t.id.startsWith('t_') ? t.id : newId('t'), name, members: emails(t.members, L.teamMembers) });
    if (teams.length >= L.teams) break;
  }
  const teamIds = new Set(teams.map((t) => t.id));
  const folders = [], folderNames = new Set();
  for (const f of arr(s.folders)) {
    const name = cleanText(obj(f).name, L.name);
    if (name.length < 1 || folderNames.has(name.toLowerCase())) continue;
    folderNames.add(name.toLowerCase());
    folders.push({ id: ID.test(f.id || '') && f.id.startsWith('f_') ? f.id : newId('f'), name, teams: [...new Set(arr(f.teams).filter((id) => teamIds.has(id)))] });
    if (folders.length >= L.folders) break;
  }
  const members = {};
  for (const [k, v] of Object.entries(obj(s.members))) {
    if (Object.keys(members).length >= L.members) break;
    const email = normEmail(k);
    if (email && typeof obj(v).download === 'boolean') members[email] = { download: v.download };
  }
  const d = obj(s.driveExport);
  const link = ['restricted', 'org', 'public'].includes(s.defaultLinkLevel) ? s.defaultLinkLevel : 'restricted';
  // Per-team policies per meeting type (ext/int/un). Missing entries mean "fall back to the org capture mode and
  // show the meeting to the owner's team only". Stored as a sparse object keyed by the team id; teams that no longer
  // exist are dropped so stale ids never accumulate. Enforcement in schedule.js lands in a follow-up; the admin can
  // already configure the matrix today.
  const teamIdsNow = new Set(teams.map((t) => t.id));
  const capChoice = (v) => (['on', 'optional', 'off'].includes(v) ? v : null);
  const visChoice = (v) => (['all', 'team', 'off'].includes(v) ? v : null);
  const teamPolicies = {};
  for (const [id, raw] of Object.entries(obj(s.teamPolicies))) {
    if (!teamIdsNow.has(id) || !raw || typeof raw !== 'object') continue;
    const slot = {};
    for (const kind of ['external', 'internal', 'unscheduled']) {
      const cell = obj(raw[kind]);
      const capture = capChoice(cell.capture);
      const visibility = visChoice(cell.visibility);
      const locked = Array.isArray(cell.locked) ? cell.locked.filter((k) => k === 'capture' || k === 'visibility') : [];
      if (capture || visibility || locked.length) slot[kind] = { ...(capture ? { capture } : {}), ...(visibility ? { visibility } : {}), ...(locked.length ? { locked } : {}) };
    }
    if (Object.keys(slot).length) teamPolicies[id] = slot;
  }
  return {
    downloadsDefault: s.downloadsDefault === true,
    externalSharing: s.externalSharing !== false,
    allowPublicLinks: s.allowPublicLinks !== false,
    autoJoinByDomain: s.autoJoinByDomain !== false,
    defaultLinkLevel: link,
    teamPolicies,
    folderMode: s.folderMode === 'manual' ? 'manual' : 'ai',
    folders, teams, members,
    removed: emails(s.removed, L.removed),
    driveExport: { enabled: d.enabled === true, sharedDriveId: typeof d.sharedDriveId === 'string' ? d.sharedDriveId.slice(0, 200) : '', shareAttendees: d.shareAttendees === true },
    captureMode: normalizeCaptureMode(s.captureMode) || DEFAULT_CAPTURE_MODE,
    hybridWaitMin: normalizeWaitMin(s.hybridWaitMin),
  };
}

// For writes: the settings without truncation, and the first cap they exceed (the caller answers 400).
export function settingsForWrite(raw) {
  const s = normalizeSettings(raw, { limits: null }), L = SETTINGS_LIMITS;
  const error = s.teams.length > L.teams ? 'too_many_teams'
    : s.teams.some((t) => t.members.length > L.teamMembers) ? 'too_many_team_members'
    : s.folders.length > L.folders ? 'too_many_folders'
    : Object.keys(s.members).length > L.members ? 'too_many_overrides'
    : s.removed.length > L.removed ? 'too_many_removed' : null;
  return { settings: s, error };
}

// Company admin: listed in admin_emails or marked admin on the member row, and a member of THIS company.
export function isOrgAdmin(org, user) {
  if (!org?.id || !user?.id || user.org_id !== org.id) return false;
  const email = normEmail(user.email);
  return user.org_role === 'admin' || (!!email && arr(org.admin_emails).map((e) => String(e).toLowerCase()).includes(email));
}

// May this person download recordings and reports? No company: yes (their own data). Admin: always.
// Member: their own override, else the company default (off unless the admin turned it on).
export function canDownload(org, user) {
  if (!org?.id || !user || user.org_id !== org.id) return true;
  if (isOrgAdmin(org, user)) return true;
  const s = normalizeSettings(org.settings);
  const own = s.members[normEmail(user.email)];
  return own ? own.download : s.downloadsDefault;
}

export const externalSharingAllowed = (org) => !org?.id || normalizeSettings(org.settings).externalSharing;
export const publicLinksAllowed = (org) => !org?.id || normalizeSettings(org.settings).allowPublicLinks;
export const autoJoinByDomainEnabled = (org) => !org?.id || normalizeSettings(org.settings).autoJoinByDomain;
export const defaultLinkLevel = (org) => (org?.id ? normalizeSettings(org.settings).defaultLinkLevel : 'restricted');

// Classify a meeting as external (at least one attendee outside the company domains), internal (all attendees
// in the domains) or unscheduled (no calendar event id at all, e.g. a bare meet.google.com link). Used by the
// per-team-policies matrix to decide capture + visibility per meeting type.
export function classifyMeeting(meeting, org) {
  if (!meeting || !meeting.calendar_event_id) return 'unscheduled';
  const domains = (org?.domains || []).map((d) => String(d).toLowerCase());
  if (!domains.length) return 'external';
  const attendees = Array.isArray(meeting.attendees) ? meeting.attendees : (Array.isArray(meeting.participants) ? meeting.participants : []);
  for (const a of attendees) {
    const email = typeof a === 'string' ? a : (a?.email || a?.address || '');
    const match = /@([^>\s]+)$/.exec(String(email || '').trim());
    if (!match) continue;
    if (!domains.includes(match[1].toLowerCase())) return 'external';
  }
  return 'internal';
}

export function teamsOf(settings, email) {
  const e = normEmail(email);
  return e ? settings.teams.filter((t) => t.members.includes(e)).map((t) => t.id) : [];
}

// Manual folders this person may use: all for an admin, else those assigned to one of their teams.
export function foldersFor(settings, email, admin = false) {
  if (admin) return settings.folders;
  const mine = new Set(teamsOf(settings, email));
  return settings.folders.filter((f) => f.teams.some((id) => mine.has(id)));
}

// Does one of this person's teams have the company folder with this id?
export function folderVisibleTo(settings, folderId, email) {
  return typeof folderId === 'string' && !!folderId && foldersFor(settings, email).some((f) => f.id === folderId);
}

// The company folder a meeting is filed in (meetings.org_folder_id, manual mode only). The personal
// folder/folders columns (AI category or the owner's own labels) are never a company folder.
export const meetingFolderId = (meeting) => (typeof meeting?.org_folder_id === 'string' && ID.test(meeting.org_folder_id) ? meeting.org_folder_id : null);

// What the app needs to know about the company's rules for this person (sent with /api/me as user.org).
export function orgPolicySummary(org, user) {
  const settings = normalizeSettings(org?.settings);
  const admin = isOrgAdmin(org, user);
  return {
    isAdmin: admin, folderMode: settings.folderMode, externalSharing: settings.externalSharing, domains: Array.isArray(org?.domains) ? org.domains : [],
    canDownload: canDownload(org, user), captureMode: settings.captureMode,
    // Manual mode: every company folder (to show a meeting's folder name) and the ones this person may file into.
    folders: settings.folderMode === 'manual' ? settings.folders.map(({ id, name }) => ({ id, name })) : [],
    myFolders: settings.folderMode === 'manual' ? foldersFor(settings, user?.email, admin).map(({ id, name }) => ({ id, name })) : [],
  };
}

export const isRemoved = (org, email) => { const e = normEmail(email); return !!e && normalizeSettings(org?.settings).removed.includes(e); };
