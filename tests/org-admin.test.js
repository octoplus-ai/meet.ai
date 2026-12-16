// Company admin console: who reads which meeting, downloads, folders and the admin endpoint.
// In-memory PostgREST stand-in: enough filters for these handlers (eq, neq, is, in, cs), PATCH/POST/DELETE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSettings, canDownload, orgPolicySummary, foldersFor, folderVisibleTo } from '../api/lib/org-settings.js';
import { meetingAccess, accessibleMeeting, downloadAllowed, listOrgMeetings, ownerSharePolicy, updateSettings } from '../api/lib/org-access.js';
import { createOrgAdminHandler } from '../api/org-admin.js';
import { createOrgMeetingsHandler } from '../api/org-meetings.js';
import { createMeetingFolderHandler } from '../api/meeting-folder.js';
import { createMediaAccessHandler } from '../api/media/access.js';
import { authorizeLegacyMedia } from '../api/lib/legacy-media.js';
import { resolveOrg } from '../api/lib/org.js';
import { accessForEmail } from '../api/lib/access.js';

const ORG = '0a000000-0000-4000-8000-000000000001', OTHER_ORG = '0a000000-0000-4000-8000-000000000002';
const U = {
  boss: '0b000000-0000-4000-8000-000000000001', ana: '0b000000-0000-4000-8000-000000000002', beto: '0b000000-0000-4000-8000-000000000003',
  cata: '0b000000-0000-4000-8000-000000000004', rival: '0b000000-0000-4000-8000-000000000005', solo: '0b000000-0000-4000-8000-000000000006',
};
const M = {
  ana1: '0c000000-0000-4000-8000-000000000001', ana2: '0c000000-0000-4000-8000-000000000002', beto1: '0c000000-0000-4000-8000-000000000003',
  rival1: '0c000000-0000-4000-8000-000000000004', gone: '0c000000-0000-4000-8000-000000000005',
};
const TEAM_SALES = 't_sales0001', TEAM_TALENT = 't_talent001';

function world({ folderMode = 'manual', downloadsDefault = false, externalSharing = true } = {}) {
  const settings = {
    folderMode, downloadsDefault, externalSharing,
    teams: [{ id: TEAM_SALES, name: 'Sales', members: ['beto@acme.test'] }, { id: TEAM_TALENT, name: 'Talent', members: ['cata@acme.test'] }],
    folders: [{ id: 'f_clients01', name: 'Clients', teams: [TEAM_SALES] }, { id: 'f_hiring001', name: 'Hiring', teams: [TEAM_TALENT] }],
    members: { 'cata@acme.test': { download: true } },
  };
  const tables = {
    sessions: [
      { token: 'boss', user_id: U.boss }, { token: 'ana', user_id: U.ana }, { token: 'beto', user_id: U.beto },
      { token: 'cata', user_id: U.cata }, { token: 'rival', user_id: U.rival }, { token: 'solo', user_id: U.solo },
    ],
    organizations: [
      { id: ORG, name: 'Acme', bot_name: 'Acme AI', logo_version: 0, domains: ['acme.test'], admin_emails: ['boss@acme.test'], setup_done: true, member_plan: 'enterprise', settings },
      { id: OTHER_ORG, name: 'Rival', bot_name: 'Rival AI', logo_version: 0, domains: ['rival.test'], admin_emails: ['rival@rival.test'], setup_done: true, member_plan: null, settings: {} },
    ],
    app_users: [
      { id: U.boss, email: 'boss@acme.test', name: 'Boss', org_id: ORG, org_role: 'admin' },
      { id: U.ana, email: 'ana@acme.test', name: 'Ana', org_id: ORG, org_role: 'member' },
      { id: U.beto, email: 'beto@acme.test', name: 'Beto', org_id: ORG, org_role: 'member' },
      { id: U.cata, email: 'cata@acme.test', name: 'Cata', org_id: ORG, org_role: 'member' },
      { id: U.rival, email: 'rival@rival.test', name: 'Rival', org_id: OTHER_ORG, org_role: 'admin' },
      { id: U.solo, email: 'solo@gmail.com', name: 'Solo', org_id: null, org_role: null },
    ],
    meetings: [
      { id: M.ana1, user_id: U.ana, title: 'Client call', status: 'done', capture_mode: 'inhouse_bot', folder: 'Clients', folders: ['Clients'], start_time: '2026-12-10T10:00:00Z', stage_info: {}, share_token: 'tok-secret', shares: [{ email: 'x@y.test', token: 'p' }], reports: [{ category: 'Sales Call', summary: 'S' }] },
      { id: M.ana2, user_id: U.ana, title: 'Interview', status: 'done', capture_mode: 'inhouse_bot', folder: 'Hiring', folders: ['Hiring'], start_time: '2026-12-11T10:00:00Z', stage_info: {}, reports: [] },
      { id: M.beto1, user_id: U.beto, title: 'Unfiled', status: 'done', capture_mode: 'inhouse_bot', folder: null, folders: [], start_time: '2026-12-12T10:00:00Z', stage_info: {}, reports: [] },
      { id: M.rival1, user_id: U.rival, title: 'Rival secret', status: 'done', capture_mode: 'inhouse_bot', folder: 'Clients', folders: ['Clients'], start_time: '2026-12-12T10:00:00Z', stage_info: {}, reports: [] },
      { id: M.gone, user_id: U.ana, title: 'Deleted', status: 'done', capture_mode: 'inhouse_bot', folder: 'Clients', folders: ['Clients'], start_time: '2026-12-13T10:00:00Z', stage_info: { deletion: { at: 'x' } }, reports: [] },
    ],
  };
  const calls = [];
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const parse = (path) => {
    const [table, qs = ''] = path.split('?');
    const filters = [];
    for (const part of qs.split('&').filter(Boolean)) {
      const i = part.indexOf('=');
      const key = decodeURIComponent(part.slice(0, i)), raw = decodeURIComponent(part.slice(i + 1));
      if (['select', 'order', 'limit', 'on_conflict'].includes(key)) continue;
      const dot = raw.indexOf('.');
      filters.push({ key, op: raw.slice(0, dot), val: raw.slice(dot + 1) });
    }
    return { table, filters };
  };
  const matches = (row, { key, op, val }) => {
    const v = row[key];
    if (op === 'eq') return v !== null && typeof v === 'object' ? JSON.stringify(v) === val : String(v) === val;
    if (op === 'neq') return String(v) !== val;
    if (op === 'is') return val === 'null' ? v == null : String(v) === val;
    if (op === 'in') return val.replace(/^\(|\)$/g, '').split(',').map((s) => s.replace(/^"|"$/g, '')).includes(String(v));
    if (op === 'cs') return Array.isArray(v) && val.replace(/^\{|\}$/g, '').split(',').every((x) => v.includes(x));
    if (op === 'gt') return true;
    throw new Error('unsupported filter ' + op);
  };
  const database = async (path, opts = {}) => {
    calls.push({ path: decodeURIComponent(path), method: opts.method || 'GET', body: opts.body });
    const { table, filters } = parse(path);
    const rows = tables[table];
    if (!rows) throw new Error('unknown table ' + table);
    const hit = rows.filter((r) => filters.every((f) => matches(r, f)));
    if (opts.method === 'PATCH') { hit.forEach((r) => Object.assign(r, clone(opts.body))); return clone(hit); }
    if (opts.method === 'DELETE') { tables[table] = rows.filter((r) => !hit.includes(r)); return []; }
    if (opts.method === 'POST') {
      const body = clone(opts.body);
      if (table === 'app_users' && rows.some((r) => r.email === body.email)) return [];
      const row = { id: '0d000000-0000-4000-8000-' + String(rows.length + 1).padStart(12, '0'), name: null, ...body };
      rows.push(row);
      return [clone(row)];
    }
    return clone(hit);
  };
  return { tables, database, calls, user: (id) => tables.app_users.find((u) => u.id === id), org: (id = ORG) => tables.organizations.find((o) => o.id === id) };
}

const req = (token, extra = {}) => ({ method: 'GET', url: '/', headers: token ? { cookie: `om_session=${token}` } : {}, ...extra });
const res = () => ({ code: 200, headers: {}, body: undefined, ended: false,
  setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, status(c) { this.code = c; return this; },
  json(b) { this.body = JSON.parse(JSON.stringify(b)); return this; }, end() { this.ended = true; return this; }, destroy() {} });

test('settings are normalized: unknown teams dropped from folders, ids kept, defaults safe', () => {
  const s = normalizeSettings({ folderMode: 'weird', downloadsDefault: 'yes', folders: [{ name: ' Clients ', teams: ['t_missing01'] }, { name: 'clients' }], teams: [{ name: 'Sales', members: ['Beto@Acme.test', 'bad'] }] });
  assert.equal(s.folderMode, 'ai');
  assert.equal(s.downloadsDefault, false, 'downloads are off unless turned on');
  assert.equal(s.externalSharing, true);
  assert.equal(s.folders.length, 1, 'duplicate names collapse');
  assert.deepEqual(s.folders[0].teams, []);
  assert.deepEqual(s.teams[0].members, ['beto@acme.test']);
  assert.match(s.teams[0].id, /^t_[a-z0-9]+$/);
});

test('read access: owner, company admin and team of the folder; never another company or a non-member', async () => {
  const w = world();
  const org = w.org(), meeting = w.tables.meetings[0], owner = w.user(U.ana);
  assert.equal(meetingAccess({ viewer: owner, meeting, owner, org }), 'owner');
  assert.equal(meetingAccess({ viewer: w.user(U.boss), meeting, owner, org }), 'admin');
  assert.equal(meetingAccess({ viewer: w.user(U.beto), meeting, owner, org }), 'team', 'Sales sees Clients');
  assert.equal(meetingAccess({ viewer: w.user(U.cata), meeting, owner, org }), null, 'Talent does not see Clients');
  assert.equal(meetingAccess({ viewer: w.user(U.rival), meeting, owner, org }), null, 'admin of another company');
  assert.equal(meetingAccess({ viewer: w.user(U.solo), meeting, owner, org }), null);
  // Through the database: the viewer's company is read from the session user, never from the request.
  assert.equal((await accessibleMeeting(w.user(U.boss), M.ana1, { database: w.database })).access, 'admin');
  assert.equal(await accessibleMeeting(w.user(U.rival), M.ana1, { database: w.database }), null);
  assert.equal(await accessibleMeeting(w.user(U.boss), M.rival1, { database: w.database }), null, 'an admin never reads another company');
  assert.equal((await accessibleMeeting(w.user(U.cata), M.ana2, { database: w.database })).access, 'team');
});

test('AI folder mode: only owners and admins read, team folders do not open meetings', async () => {
  const w = world({ folderMode: 'ai' });
  assert.equal(await accessibleMeeting(w.user(U.beto), M.ana1, { database: w.database }), null);
  assert.equal((await accessibleMeeting(w.user(U.boss), M.ana1, { database: w.database })).access, 'admin');
  const list = await listOrgMeetings(w.user(U.beto), { database: w.database });
  assert.deepEqual(list.meetings, []);
});

test('company meeting lists: admins see every member (not other companies), teams see their folders only', async () => {
  const w = world();
  const admin = await listOrgMeetings(w.user(U.boss), { database: w.database });
  assert.equal(admin.admin, true);
  assert.deepEqual(admin.meetings.map((m) => m.id).sort(), [M.ana1, M.ana2, M.beto1].sort(), 'deleted and other-company meetings left out');
  assert.equal(admin.members.length, 4);
  const sales = await listOrgMeetings(w.user(U.beto), { database: w.database });
  assert.deepEqual(sales.meetings.map((m) => m.id), [M.ana1]);
  assert.deepEqual(sales.members, [], 'members list is for admins');
  assert.deepEqual((await listOrgMeetings(w.user(U.beto), { database: w.database, folder: 'Hiring' })).meetings, [], 'a folder of another team');
  assert.deepEqual((await listOrgMeetings(w.user(U.boss), { database: w.database, userId: U.beto })).meetings.map((m) => m.id), [M.beto1]);
  assert.ok(sales.meetings.every((m) => !('share_token' in m) && !('shares' in m)));
});

test('org-meetings detail strips share secrets and 404s what the viewer cannot read', async () => {
  const w = world();
  const handler = createOrgMeetingsHandler({ database: w.database });
  const ok = res(); await handler(req('beto', { url: '/?id=' + M.ana1 }), ok);
  assert.equal(ok.code, 200);
  assert.equal(ok.body.access, 'team');
  assert.equal(ok.body.meeting.share_token, undefined);
  assert.deepEqual(ok.body.meeting.shares, []);
  assert.equal(ok.body.canDownload, false, 'members cannot download by default');
  for (const [token, id] of [['cata', M.ana1], ['rival', M.ana1], ['boss', M.gone], ['boss', M.rival1]]) {
    const r = res(); await handler(req(token, { url: '/?id=' + id }), r);
    assert.equal(r.code, 404, token + ' ' + id);
  }
  const anon = res(); await handler(req(null, { url: '/' }), anon);
  assert.equal(anon.code, 401);
});

test('downloads: off for members by default, per-person override, admins always, no company keeps them', async () => {
  const w = world();
  const org = w.org();
  assert.equal(canDownload(org, w.user(U.ana)), false);
  assert.equal(canDownload(org, w.user(U.cata)), true, 'override');
  assert.equal(canDownload(org, w.user(U.boss)), true, 'admin');
  assert.equal(canDownload(null, w.user(U.solo)), true, 'no company');
  assert.equal(canDownload({ ...org, settings: { downloadsDefault: true } }, w.user(U.ana)), true);
  const db = { database: w.database };
  const meeting = w.tables.meetings[0];
  assert.equal(await downloadAllowed({ access: 'owner', meeting }, w.user(U.ana), db), false, 'the owner too, when the company says so');
  assert.equal(await downloadAllowed({ access: 'admin', meeting }, w.user(U.boss), db), true);
  assert.equal(await downloadAllowed({ access: 'team', meeting }, w.user(U.cata), db), true);
  assert.equal(await downloadAllowed({ access: 'share', meeting }, null, db), false, 'a share link never gives more than the owner has');
  assert.equal(await downloadAllowed({ access: 'share', meeting: w.tables.meetings[3] }, null, db), true, 'the owner is an admin of their company');
  assert.deepEqual(orgPolicySummary(org, w.user(U.ana)), { isAdmin: false, folderMode: 'manual', externalSharing: true, domains: ['acme.test'], canDownload: false, myFolders: [] });
  assert.deepEqual(orgPolicySummary(org, w.user(U.beto)).myFolders, ['Clients']);
  assert.deepEqual(orgPolicySummary(org, w.user(U.boss)).myFolders, ['Clients', 'Hiring']);
});

test('media "save as" (download=1) is refused without the permission; playback is not', async () => {
  const w = world();
  const streamed = [];
  const handler = createMediaAccessHandler({
    authorize: (r, meetingId) => authorizeLegacyMedia(r, meetingId, null, { database: w.database }),
    mayDownload: (auth, viewer) => downloadAllowed(auth, viewer, { database: w.database }),
    stream: async (_req, response, meeting, kind, { download }) => { streamed.push({ id: meeting.id, download }); response.status(302).end(); },
  });
  const run = async (token, id, download) => { const r = res(); await handler(req(token, { url: `/?meetingId=${id}&kind=recording${download ? '&download=1' : ''}` }), r); return r.code; };
  assert.equal(await run('ana', M.ana1, false), 302, 'the owner plays');
  assert.equal(await run('ana', M.ana1, true), 403, 'the owner cannot save: company downloads off');
  assert.equal(await run('boss', M.ana1, true), 302, 'admins always can');
  assert.equal(await run('beto', M.ana1, false), 302, 'Sales plays a Clients meeting');
  assert.equal(await run('beto', M.ana1, true), 403);
  assert.equal(await run('cata', M.ana2, true), 302, 'Cata has a download override');
  assert.equal(await run('cata', M.ana1, false), 401, 'not her folder');
  assert.equal(await run('rival', M.ana1, false), 401);
  assert.equal(await run('solo', M.ana1, false), 401);
  assert.deepEqual(streamed.filter((s) => s.download).map((s) => s.id), [M.ana1, M.ana2]);
});

test('folders: manual mode files one company folder, from your teams (admins from all); AI mode stays free', async () => {
  const w = world();
  const handler = createMeetingFolderHandler({ database: w.database });
  const post = async (token, body) => { const r = res(); await handler(req(token, { method: 'POST', body }), r); return r; };
  assert.equal((await post('ana', { meetingId: M.ana1, folders: ['Hiring'] })).code, 403, 'Ana is in no team');
  assert.equal((await post('ana', { meetingId: M.ana1, folders: [] })).code, 200, 'unfiling is always allowed');
  const admin = await post('boss', { meetingId: M.ana1, folders: ['hiring'] });
  assert.equal(admin.code, 200);
  assert.deepEqual(admin.body.folders, ['Hiring'], 'admins file any member meeting, canonical name');
  assert.equal(w.tables.meetings[0].folder, 'Hiring');
  assert.equal((await post('beto', { meetingId: M.beto1, folders: ['Clients'] })).code, 200, 'own meeting, own team folder');
  assert.equal((await post('beto', { meetingId: M.beto1, folders: ['Clients', 'Hiring'] })).code, 400, 'one folder in manual mode');
  assert.equal((await post('cata', { meetingId: M.ana2, folders: [] })).code, 403, 'team readers cannot refile');
  assert.equal((await post('rival', { meetingId: M.ana1, folders: [] })).code, 404);
  const ai = world({ folderMode: 'ai' });
  const free = createMeetingFolderHandler({ database: ai.database });
  const r = res(); await free(req('ana', { method: 'POST', body: { meetingId: M.ana1, folders: ['My own', 'Two'] } }), r);
  assert.deepEqual(r.body.folders, ['My own', 'Two']);
});

test('admin console: only the company admin, people by company domain, last admin kept, removal signs out', async () => {
  const w = world();
  const handler = createOrgAdminHandler({ database: w.database, env: {}, mutationGuard: () => {} });
  const call = async (token, body) => { const r = res(); await handler(req(token, body ? { method: 'POST', body } : {}), r); return r; };
  assert.equal((await call('ana')).code, 403);
  assert.equal((await call('rival', { action: 'removeMember', email: 'ana@acme.test' })).body.error, 'email_outside_company', 'another company admin acts on their own company only');
  assert.equal(w.user(U.ana).org_id, ORG);
  assert.equal(w.org(OTHER_ORG).settings.removed, undefined);
  assert.equal((await call(null)).code, 401);
  const state = await call('boss');
  assert.equal(state.code, 200);
  assert.equal(state.body.org.id, ORG);
  assert.deepEqual(state.body.members.map((m) => [m.email, m.role, m.download]).sort(), [['ana@acme.test', 'member', false], ['beto@acme.test', 'member', false], ['boss@acme.test', 'admin', true], ['cata@acme.test', 'member', true]]);

  assert.equal((await call('boss', { action: 'addMember', email: 'x@gmail.com' })).body.error, 'email_outside_company');
  assert.equal((await call('boss', { action: 'addMember', email: 'rival@rival.test' })).body.error, 'email_outside_company');
  const added = await call('boss', { action: 'addMember', email: 'New@Acme.test', teams: [TEAM_SALES], download: true });
  assert.equal(added.code, 200);
  const fresh = w.tables.app_users.find((u) => u.email === 'new@acme.test');
  assert.equal(fresh.org_id, ORG);
  assert.equal(fresh.plan, 'enterprise', 'pre-provisioned with the company plan');
  assert.ok(added.body.members.find((m) => m.email === 'new@acme.test').pending, 'no name until the first Google sign-in');
  assert.deepEqual(w.org().settings.teams.find((t) => t.id === TEAM_SALES).members.sort(), ['beto@acme.test', 'new@acme.test']);
  assert.equal(w.org().settings.members['new@acme.test'].download, true);

  assert.equal((await call('boss', { action: 'updateMember', email: 'boss@acme.test', role: 'member' })).body.error, 'last_admin');
  assert.equal((await call('boss', { action: 'removeMember', email: 'boss@acme.test' })).body.error, 'cannot_remove_yourself');
  assert.equal((await call('boss', { action: 'updateMember', email: 'ana@acme.test', role: 'admin' })).code, 200);
  assert.ok(w.org().admin_emails.includes('ana@acme.test'));
  assert.equal(w.user(U.ana).org_role, 'admin');

  assert.equal((await call('boss', { action: 'removeMember', email: 'beto@acme.test' })).code, 200);
  assert.equal(w.user(U.beto).org_id, null);
  assert.ok(!w.tables.sessions.some((s) => s.user_id === U.beto), 'signed out');
  assert.ok(w.org().settings.removed.includes('beto@acme.test'));
  assert.ok(!w.org().settings.teams.some((t) => t.members.includes('beto@acme.test')));
  // Removed people never come back through the company domain.
  assert.equal(await resolveOrg(w.database, w.user(U.beto)), null);
  assert.deepEqual(await accessForEmail('beto@acme.test', { database: async (p) => (p.startsWith('app_access') ? [] : w.database(p)), env: {} }), { allowed: false, source: null, plan: null });
  assert.equal((await accessForEmail('someone@acme.test', { database: async (p) => (p.startsWith('app_access') ? [] : w.database(p)), env: {} })).allowed, true);
  // Adding them again lifts the removal.
  assert.equal((await call('boss', { action: 'addMember', email: 'beto@acme.test' })).code, 200);
  assert.ok(!w.org().settings.removed.includes('beto@acme.test'));
  assert.equal(w.user(U.beto).org_id, ORG);
});

test('admin console: teams, folders and policies are saved normalized; the session decides the company', async () => {
  const w = world();
  const handler = createOrgAdminHandler({ database: w.database, env: {}, mutationGuard: () => {} });
  const call = async (body) => { const r = res(); await handler(req('boss', { method: 'POST', body: { orgId: OTHER_ORG, ...body } }), r); return r; };
  assert.equal((await call({ action: 'saveTeams', teams: [{ name: 'Ops', members: ['ana@acme.test'] }, { name: 'Bad', members: ['x@rival.test'] }] })).body.error, 'email_outside_company');
  const teams = await call({ action: 'saveTeams', teams: [{ id: TEAM_SALES, name: 'Sales', members: ['beto@acme.test'] }, { name: 'Ops', members: ['ana@acme.test'] }] });
  assert.equal(teams.code, 200);
  const ops = teams.body.settings.teams.find((t) => t.name === 'Ops');
  assert.ok(ops.id.startsWith('t_'));
  assert.equal(w.org(OTHER_ORG).settings.teams, undefined, 'orgId in the body is ignored');
  const folders = await call({ action: 'saveFolders', folderMode: 'manual', folders: [{ name: 'Ops room', teams: [ops.id, 't_unknown01'] }] });
  assert.deepEqual(folders.body.settings.folders.map((f) => [f.name, f.teams]), [['Ops room', [ops.id]]]);
  const policies = await call({ action: 'savePolicies', downloadsDefault: true, externalSharing: false, driveExport: { enabled: true, sharedDriveId: 'nope' } });
  assert.equal(policies.body.error, 'invalid_drive');
  const ok = await call({ action: 'savePolicies', downloadsDefault: true, externalSharing: false });
  assert.equal(ok.body.settings.downloadsDefault, true);
  assert.equal(ok.body.settings.externalSharing, false);
  assert.equal((await call({ action: 'nope' })).body.error, 'unknown_action');
});

test('admin console mutations require the same-origin guard', async () => {
  const w = world();
  const guard = () => { throw Object.assign(new Error('forbidden'), { status: 403, code: 'forbidden_origin' }); };
  const handler = createOrgAdminHandler({ database: w.database, env: {}, mutationGuard: guard });
  const r = res(); await handler(req('boss', { method: 'POST', body: { action: 'savePolicies', downloadsDefault: true } }), r);
  assert.equal(r.code, 403);
  assert.equal(w.org().settings.downloadsDefault, false);
});

test('settings compare-and-set: a concurrent change is retried, never overwritten', async () => {
  const w = world();
  let raced = false;
  const database = async (path, opts) => {
    if (opts?.method === 'PATCH' && path.includes('settings=eq.') && !raced) {
      raced = true;
      w.org().settings = { ...w.org().settings, externalSharing: false }; // another admin saved first
    }
    return w.database(path, opts);
  };
  await updateSettings(ORG, (s) => ({ ...s, downloadsDefault: true }), { database });
  assert.equal(w.org().settings.downloadsDefault, true);
  assert.equal(w.org().settings.externalSharing, false, 'the other admin change survives');
});

test('company policy: no sharing outside the company when the admin turned it off', async () => {
  const on = world();
  assert.deepEqual((await ownerSharePolicy(U.ana, { database: on.database })).outside(['client@other.test']), []);
  const off = world({ externalSharing: false });
  const policy = await ownerSharePolicy(U.ana, { database: off.database });
  assert.equal(policy.externalAllowed, false);
  assert.deepEqual(policy.outside(['client@other.test', 'beto@acme.test', 'x@gmail.com']), ['client@other.test', 'x@gmail.com']);
  const solo = await ownerSharePolicy(U.solo, { database: off.database });
  assert.equal(solo.externalAllowed, true, 'people without a company keep sharing as before');
});

test('folder helpers: visibility by team, admins see all folders', () => {
  const s = normalizeSettings(world().org().settings);
  assert.equal(folderVisibleTo(s, 'clients', 'beto@acme.test'), true);
  assert.equal(folderVisibleTo(s, 'Hiring', 'beto@acme.test'), false);
  assert.deepEqual(foldersFor(s, 'nobody@acme.test').map((f) => f.name), []);
  assert.deepEqual(foldersFor(s, 'nobody@acme.test', true).map((f) => f.name), ['Clients', 'Hiring']);
});
