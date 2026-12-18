// Company admin console (Administración). Only an admin of the caller's OWN company (org id from the session,
// never from the request). Settings live in organizations.settings (api/lib/org-settings.js normalizes them).
// GET  -> { org, settings, members, driveAvailable }
// POST { action, ... } (same-origin JSON only):
//   addMember     { email, role?, download?, teams? }   company domains only; pre-provisions the account so the
//                                                       first Google sign-in lands in the company with its plan
//   updateMember  { email, role?, download?, teams? }
//   removeMember  { email }                             detaches, signs out, never re-joins by domain; the account
//                                                       goes back to free with auto-join off and the default bot
//                                                       name, and their future scheduled meetings are skipped
//                                                       (error 'removed_from_company'). NOT done: Drive files
//                                                       already shared with them keep their Drive permission.
//   saveTeams     { teams: [{ id?, name, members }] }
//   saveFolders   { folderMode, folders: [{ id?, name, teams }] }
//   savePolicies  { downloadsDefault?, externalSharing?, allowPublicLinks?, autoJoinByDomain?, defaultLinkLevel?,
//                   driveExport?: { enabled?, shareAttendees? }, captureMode?, hybridWaitMin? }
//   saveTeamPolicies { teamPolicies: { "<teamId>": { external?: { capture?, visibility?, locked? }, internal?: {...}, unscheduled?: {...} } } }
//                 The Shared Drive id is set by OctoMeet only (internal /api/admin/orgs); sending another one is 403.
// Caps (teams, folders, team members, overrides, removed people) answer 400 instead of truncating.
import { sb, withoutColumn } from './lib/supa.js';
import { requireZoomMutation } from './lib/zoom-security.js';
import { emailDomain, defaultBotName } from './lib/org.js';
import { normalizeSettings, isOrgAdmin, canDownload, teamsOf, foldersFor, normEmail } from './lib/org-settings.js';
import { sessionViewer, loadOrg, updateSettings, USER_FIELDS } from './lib/org-access.js';
import { parseDriveId, exportEnabled } from './lib/drive-export.js';
import { handOffFollowers } from './lib/org-meetings.js';
import { normalizeCaptureMode } from './lib/capture-mode.js';

const enc = encodeURIComponent;
const fail = (status, error) => Object.assign(new Error(error), { status, code: error });
const lower = (list) => (Array.isArray(list) ? list : []).map((e) => String(e).toLowerCase());

export async function consoleState(org, viewer, { database = sb, env = process.env } = {}) {
  const settings = normalizeSettings(org.settings);
  const rows = (await database(`app_users?org_id=eq.${enc(org.id)}&select=${USER_FIELDS}&order=email.asc`)) || [];
  // Lightweight pass over org meetings: enough to tell, per member, how many calls they can see
  // (own + shared with them + company folders their teams can read). Light fields, one roundtrip.
  // Tolerate pre-migration databases that don't have org_primary_id or org_folder_id yet: without them,
  // the admin console still opens with a Shared Calls count of 0.
  const meetings = (await withoutColumn(
    () => database(`meetings?org_primary_id=eq.${enc(org.id)}&select=id,user_id,shares,org_folder_id`),
    () => [],
  )) || [];
  const emailOf = Object.fromEntries(rows.map((u) => [u.id, (u.email || '').toLowerCase()]));
  const sharedEmails = meetings.map((m) => new Set((Array.isArray(m.shares) ? m.shares : [])
    .filter((s) => s && s.email && !s.revoked).map((s) => String(s.email).toLowerCase())));
  const members = rows.map((u, _idx) => {
    const admin = isOrgAdmin(org, u);
    const myFolders = settings.folderMode === 'manual' ? foldersFor(settings, u.email, admin) : [];
    const myFolderIds = new Set(myFolders.map((f) => f.id));
    const email = (u.email || '').toLowerCase();
    // Admin: every org meeting. Member: own + explicit shares + manual-folder reads via their teams.
    const sharedCalls = admin ? meetings.length : meetings.reduce((n, m, i) => {
      if (m.user_id === u.id) return n + 1;
      if (sharedEmails[i].has(email)) return n + 1;
      if (m.org_folder_id && myFolderIds.has(m.org_folder_id)) return n + 1;
      return n;
    }, 0);
    return {
      id: u.id, email: u.email, name: u.name || '', picture: u.picture || '',
      role: admin ? 'admin' : 'member', pending: !u.name, // name arrives with the first Google sign-in
      download: canDownload(org, u), teams: teamsOf(settings, u.email), me: u.id === viewer.id,
      // Which company folders this person can read (manual mode); admins read every folder.
      viewAccess: admin ? 'all' : myFolders.map(({ id, name }) => ({ id, name })),
      sharedCalls,
    };
  });
  return {
    org: { id: org.id, name: org.name, domains: org.domains || [], memberPlan: org.member_plan || null },
    settings: { ...settings, removed: settings.removed }, members, driveAvailable: exportEnabled(env),
  };
}

function inCompany(org, email) {
  const e = normEmail(email);
  if (!e) throw fail(400, 'invalid_email');
  if (!lower(org.domains).includes(emailDomain(e))) throw fail(400, 'email_outside_company');
  return e;
}

async function setAdmin(org, email, admin, { database }) {
  const list = lower(org.admin_emails).filter((e) => e !== email);
  if (admin) list.push(email);
  await database(`organizations?id=eq.${enc(org.id)}`, { method: 'PATCH', body: { admin_emails: list, updated_at: new Date().toISOString() } });
  await database(`app_users?org_id=eq.${enc(org.id)}&email=eq.${enc(email)}`, { method: 'PATCH', body: { org_role: admin ? 'admin' : 'member' } });
  org.admin_emails = list;
}

async function adminCount(org, { database }) {
  const rows = (await database(`app_users?org_id=eq.${enc(org.id)}&select=${USER_FIELDS}`)) || [];
  return rows.filter((u) => isOrgAdmin(org, u)).length;
}

const withTeams = (settings, email, teamIds) => {
  if (!Array.isArray(teamIds)) return settings.teams;
  const want = new Set(teamIds);
  return settings.teams.map((t) => ({ ...t, members: want.has(t.id) ? [...new Set([...t.members, email])] : t.members.filter((m) => m !== email) }));
};

export function createOrgAdminHandler({ database = sb, env = process.env, mutationGuard = requireZoomMutation, handOff = handOffFollowers, now = Date.now } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const viewer = await sessionViewer(req, { database });
      if (!viewer) return res.status(401).json({ error: 'not authenticated' });
      const org = await loadOrg(viewer.org_id, { database });
      if (!org || !isOrgAdmin(org, viewer)) return res.status(403).json({ error: 'org admin only' });
      if (req.method === 'GET') return res.status(200).json(await consoleState(org, viewer, { database, env }));
      if (req.method !== 'POST') return res.status(405).json({ error: 'GET or POST' });
      mutationGuard(req);
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const deps = { database };

      if (body.action === 'addMember' || body.action === 'updateMember') {
        const email = inCompany(org, body.email);
        let user = (await database(`app_users?email=eq.${enc(email)}&select=${USER_FIELDS}`))?.[0];
        if (user?.org_id && user.org_id !== org.id) throw fail(409, 'member_of_another_company');
        if (body.action === 'updateMember' && user?.org_id !== org.id) throw fail(404, 'not_a_member');
        if (body.action === 'addMember') {
          const seat = { org_id: org.id, org_role: 'member', ...(org.member_plan ? { plan: org.member_plan } : {}), ...(org.setup_done && org.bot_name ? { notetaker_name: org.bot_name } : {}) };
          if (!user) {
            await database('app_users?on_conflict=email', { method: 'POST', prefer: 'resolution=ignore-duplicates', body: { email, plan: org.member_plan || 'free', notetaker_name: org.bot_name || defaultBotName(org.name), org_id: org.id, org_role: 'member' } });
          }
          await database(`app_users?email=eq.${enc(email)}&org_id=is.null`, { method: 'PATCH', body: seat });
          user = (await database(`app_users?email=eq.${enc(email)}&select=${USER_FIELDS}`))?.[0];
          if (!user || user.org_id !== org.id) throw fail(409, 'member_of_another_company');
        }
        if (typeof body.role === 'string') {
          const admin = body.role === 'admin';
          if (!admin && isOrgAdmin(org, user) && (await adminCount(org, deps)) <= 1) throw fail(400, 'last_admin');
          await setAdmin(org, email, admin, deps);
        }
        await updateSettings(org.id, (s) => ({
          ...s, removed: s.removed.filter((e) => e !== email), teams: withTeams(s, email, body.teams),
          members: typeof body.download === 'boolean' ? { ...s.members, [email]: { download: body.download } } : s.members,
        }), deps);
      } else if (body.action === 'removeMember') {
        const email = inCompany(org, body.email);
        if (email === normEmail(viewer.email)) throw fail(400, 'cannot_remove_yourself');
        const user = (await database(`app_users?org_id=eq.${enc(org.id)}&email=eq.${enc(email)}&select=${USER_FIELDS}`))?.[0];
        if (user && isOrgAdmin(org, user) && (await adminCount(org, deps)) <= 1) throw fail(400, 'last_admin');
        if (lower(org.admin_emails).includes(email)) await setAdmin(org, email, false, deps);
        await updateSettings(org.id, (s) => {
          const { [email]: _drop, ...members } = s.members;
          return { ...s, members, removed: [...s.removed, email], teams: s.teams.map((t) => ({ ...t, members: t.members.filter((m) => m !== email) })) };
        }, deps);
        if (user) {
          // Their future scheduled meetings first (a retry still finds them in the company if a later step fails).
          const at = new Date(now()).toISOString();
          const skipped = (await database(`meetings?user_id=eq.${enc(user.id)}&status=eq.scheduled&start_time=gt.${enc(at)}`, {
            method: 'PATCH', prefer: 'return=representation', body: { status: 'skipped', error: 'removed_from_company', status_synced_at: at },
          })) || [];
          // Colleagues following one of those meetings keep their bot: the oldest follower takes it over.
          for (const m of skipped) if (!m.org_primary_id) await Promise.resolve().then(() => handOff(m.id)).catch(() => console.error('[org-admin] follower hand-off failed'));
          // Out of the company: no company plan, no company bot name, no bot joining on their own calendar.
          await database(`app_users?id=eq.${enc(user.id)}&org_id=eq.${enc(org.id)}`, { method: 'PATCH', body: { org_id: null, org_role: null, auto_join: false, plan: 'free', notetaker_name: 'OctoMeet AI' } });
          await database(`sessions?user_id=eq.${enc(user.id)}`, { method: 'DELETE' });
        }
      } else if (body.action === 'saveTeams') {
        if (!Array.isArray(body.teams)) throw fail(400, 'invalid_teams');
        const teams = body.teams.map((t) => ({ id: t?.id, name: t?.name, members: (Array.isArray(t?.members) ? t.members : []).map((e) => inCompany(org, e)) }));
        await updateSettings(org.id, (s) => ({ ...s, teams }), deps);
      } else if (body.action === 'saveFolders') {
        if (!Array.isArray(body.folders)) throw fail(400, 'invalid_folders');
        await updateSettings(org.id, (s) => ({ ...s, folderMode: body.folderMode === 'manual' ? 'manual' : 'ai', folders: body.folders.map((f) => ({ id: f?.id, name: f?.name, teams: f?.teams })) }), deps);
      } else if (body.action === 'saveTeamPolicies') {
        // Per-team × meeting-type (external / internal / unscheduled) capture and visibility. The normalizer
        // validates enums, strips stale team ids and drops empty entries; invalid shapes just get coerced away.
        if (!body.teamPolicies || typeof body.teamPolicies !== 'object') throw fail(400, 'invalid_team_policies');
        await updateSettings(org.id, (s) => ({ ...s, teamPolicies: body.teamPolicies }), deps);
      } else if (body.action === 'savePolicies') {
        const drive = body.driveExport && typeof body.driveExport === 'object' ? body.driveExport : null;
        if (body.captureMode !== undefined && !normalizeCaptureMode(body.captureMode)) throw fail(400, 'invalid_capture_mode');
        const wait = body.hybridWaitMin === undefined ? undefined : Number(body.hybridWaitMin);
        if (wait !== undefined && !(Number.isInteger(wait) && wait >= 1 && wait <= 10)) throw fail(400, 'invalid_wait');
        await updateSettings(org.id, (s) => {
          let driveExport = s.driveExport;
          if (drive) {
            // Only OctoMeet sets the Shared Drive id; the company admin switches the copy on/off.
            if (drive.sharedDriveId !== undefined && parseDriveId(drive.sharedDriveId) !== parseDriveId(s.driveExport.sharedDriveId)) throw fail(403, 'drive_managed_by_octomeet');
            const enabled = typeof drive.enabled === 'boolean' ? drive.enabled : s.driveExport.enabled;
            if (enabled && !parseDriveId(s.driveExport.sharedDriveId)) throw fail(400, 'drive_not_configured');
            driveExport = { ...s.driveExport, enabled, shareAttendees: typeof drive.shareAttendees === 'boolean' ? drive.shareAttendees : s.driveExport.shareAttendees };
          }
          return {
            ...s, driveExport,
            ...(typeof body.downloadsDefault === 'boolean' ? { downloadsDefault: body.downloadsDefault } : {}),
            ...(typeof body.externalSharing === 'boolean' ? { externalSharing: body.externalSharing } : {}),
            ...(typeof body.allowPublicLinks === 'boolean' ? { allowPublicLinks: body.allowPublicLinks } : {}),
            ...(typeof body.autoJoinByDomain === 'boolean' ? { autoJoinByDomain: body.autoJoinByDomain } : {}),
            ...(['restricted', 'org', 'public'].includes(body.defaultLinkLevel) ? { defaultLinkLevel: body.defaultLinkLevel } : {}),
            ...(body.captureMode !== undefined ? { captureMode: body.captureMode } : {}),
            ...(wait !== undefined ? { hybridWaitMin: wait } : {}),
          };
        }, deps);
      } else {
        throw fail(400, 'unknown_action');
      }
      const fresh = await loadOrg(org.id, deps);
      return res.status(200).json(await consoleState(fresh, viewer, { database, env }));
    } catch (e) {
      const status = [400, 403, 404, 409].includes(e?.status) ? e.status : e instanceof SyntaxError ? 400 : 500;
      if (status === 500) console.error('[org-admin]', e?.message || 'error');
      return res.status(status).json({ error: status === 500 ? 'unavailable' : (e.code || e.message) });
    }
  };
}

export default createOrgAdminHandler();
