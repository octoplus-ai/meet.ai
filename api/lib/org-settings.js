// Company settings (organizations.settings jsonb), edited by the company's admins in Administración
// (api/org-admin.js). Pure functions only: every write goes through normalizeSettings, every reader uses the
// helpers below, so a malformed or older row never breaks a request.
//
//   downloadsDefault  members may download recordings/reports unless their own entry says otherwise (default OFF)
//   externalSharing   members may share outside the company (recaps, per-person invites, public links); default ON
//   folderMode        'ai' (folders from the AI meeting type, the historical behavior) or 'manual' (company list)
//   folders           [{ id, name, teams: [teamId] }]: the manual list; team members read meetings filed there
//   teams             [{ id, name, members: [email] }]
//   members           { email: { download: bool } }: per-person overrides
//   removed           [email]: people an admin took out; they never re-join by domain
//   driveExport       { enabled, sharedDriveId, shareAttendees } (api/lib/drive-export.js validates it)
import { cleanText } from './org.js';

export const SETTINGS_LIMITS = { name: 60, teams: 50, folders: 100, teamMembers: 500, members: 2000, removed: 2000 };
const EMAIL = /^[a-z0-9._%+'-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const ID = /^[a-z]_[a-z0-9]{6,24}$/;

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const arr = (v) => (Array.isArray(v) ? v : []);
export const normEmail = (v) => { const e = String(v ?? '').trim().toLowerCase(); return EMAIL.test(e) && e.length <= 254 ? e : null; };
const emails = (list, max) => [...new Set(arr(list).map(normEmail).filter(Boolean))].slice(0, max);

export function newId(prefix) {
  const bytes = new Uint8Array(9);
  globalThis.crypto.getRandomValues(bytes);
  return `${prefix}_${[...bytes].map((b) => (b % 36).toString(36)).join('')}`;
}

// The canonical settings object. Unknown keys are dropped; ids are kept when valid (references stay stable),
// otherwise minted. Duplicate team/folder names (case-insensitive) keep the first one.
export function normalizeSettings(raw) {
  const s = obj(raw);
  const teams = [], teamNames = new Set();
  for (const t of arr(s.teams)) {
    const name = cleanText(obj(t).name, SETTINGS_LIMITS.name);
    if (name.length < 1 || teamNames.has(name.toLowerCase())) continue;
    teamNames.add(name.toLowerCase());
    teams.push({ id: ID.test(t.id || '') && t.id.startsWith('t_') ? t.id : newId('t'), name, members: emails(t.members, SETTINGS_LIMITS.teamMembers) });
    if (teams.length >= SETTINGS_LIMITS.teams) break;
  }
  const teamIds = new Set(teams.map((t) => t.id));
  const folders = [], folderNames = new Set();
  for (const f of arr(s.folders)) {
    const name = cleanText(obj(f).name, SETTINGS_LIMITS.name);
    if (name.length < 1 || folderNames.has(name.toLowerCase())) continue;
    folderNames.add(name.toLowerCase());
    folders.push({ id: ID.test(f.id || '') && f.id.startsWith('f_') ? f.id : newId('f'), name, teams: [...new Set(arr(f.teams).filter((id) => teamIds.has(id)))] });
    if (folders.length >= SETTINGS_LIMITS.folders) break;
  }
  const members = {};
  for (const [k, v] of Object.entries(obj(s.members)).slice(0, SETTINGS_LIMITS.members)) {
    const email = normEmail(k);
    if (email && typeof obj(v).download === 'boolean') members[email] = { download: v.download };
  }
  const d = obj(s.driveExport);
  return {
    downloadsDefault: s.downloadsDefault === true,
    externalSharing: s.externalSharing !== false,
    folderMode: s.folderMode === 'manual' ? 'manual' : 'ai',
    folders, teams, members,
    removed: emails(s.removed, SETTINGS_LIMITS.removed),
    driveExport: { enabled: d.enabled === true, sharedDriveId: typeof d.sharedDriveId === 'string' ? d.sharedDriveId.slice(0, 200) : '', shareAttendees: d.shareAttendees === true },
  };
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

export function folderVisibleTo(settings, folderName, email) {
  const name = String(folderName || '').trim().toLowerCase();
  return !!name && foldersFor(settings, email).some((f) => f.name.toLowerCase() === name);
}

// The folder names a meeting is filed under (manual choice only; the AI category is not a company folder).
export function meetingFolderNames(meeting) {
  const list = arr(meeting?.folders).filter((f) => typeof f === 'string' && f.trim());
  return list.length ? list : (typeof meeting?.folder === 'string' && meeting.folder.trim() ? [meeting.folder] : []);
}

// What the app needs to know about the company's rules for this person (sent with /api/me as user.org).
export function orgPolicySummary(org, user) {
  const settings = normalizeSettings(org?.settings);
  const admin = isOrgAdmin(org, user);
  return {
    isAdmin: admin, folderMode: settings.folderMode, externalSharing: settings.externalSharing, domains: Array.isArray(org?.domains) ? org.domains : [],
    canDownload: canDownload(org, user), myFolders: settings.folderMode === 'manual' ? foldersFor(settings, user?.email, admin).map((f) => f.name) : [],
  };
}

export const isRemoved = (org, email) => { const e = normEmail(email); return !!e && normalizeSettings(org?.settings).removed.includes(e); };
