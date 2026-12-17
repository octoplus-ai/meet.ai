// Company admin console: who reads which meeting, downloads, folders and the admin endpoint.
// In-memory PostgREST stand-in: enough filters for these handlers (eq, neq, is, in, cs, gt), PATCH/POST/DELETE.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { normalizeSettings, canDownload, orgPolicySummary, foldersFor, folderVisibleTo } from '../api/lib/org-settings.js';
import { meetingAccess, accessibleMeeting, downloadAllowed, listOrgMeetings, ownerSharePolicy, updateSettings, loadOrg } from '../api/lib/org-access.js';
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
  rival1: '0c000000-0000-4000-8000-000000000004', gone: '0c000000-0000-4000-8000-000000000005', personal: '0c000000-0000-4000-8000-000000000006',
};
const TEAM_SALES = 't_sales0001', TEAM_TALENT = 't_talent001', F_CLIENTS = 'f_clients01', F_HIRING = 'f_hiring001';
const FUTURE = '2099-01-01T10:00:00Z';

function world({ folderMode = 'manual', downloadsDefault = false, externalSharing = true } = {}) {
  const settings = {
    folderMode, downloadsDefault, externalSharing,
    teams: [{ id: TEAM_SALES, name: 'Sales', members: ['beto@acme.test'] }, { id: TEAM_TALENT, name: 'Talent', members: ['cata@acme.test'] }],
    folders: [{ id: F_CLIENTS, name: 'Clients', teams: [TEAM_SALES] }, { id: F_HIRING, name: 'Hiring', teams: [TEAM_TALENT] }],
    members: { 'cata@acme.test': { download: true } },
  };
  const tables = {
    sessions: ['boss', 'ana', 'beto', 'cata', 'rival', 'solo'].map((token) => ({ token, user_id: U[token], expires_at: FUTURE })),
    organizations: [
      { id: ORG, name: 'Acme', bot_name: 'Acme AI', logo_version: 0, domains: ['acme.test'], admin_emails: ['boss@acme.test'], setup_done: true, member_plan: 'enterprise', settings, settings_version: 0 },
      { id: OTHER_ORG, name: 'Rival', bot_name: 'Rival AI', logo_version: 0, domains: ['rival.test'], admin_emails: ['rival@rival.test'], setup_done: true, member_plan: null, settings: {}, settings_version: 0 },
    ],
    app_users: [
      { id: U.boss, email: 'boss@acme.test', name: 'Boss', org_id: ORG, org_role: 'admin' },
      { id: U.ana, email: 'ana@acme.test', name: 'Ana', org_id: ORG, org_role: 'member', plan: 'enterprise', auto_join: true, notetaker_name: 'Acme AI' },
      { id: U.beto, email: 'beto@acme.test', name: 'Beto', org_id: ORG, org_role: 'member', plan: 'enterprise', auto_join: true, notetaker_name: 'Acme AI' },
      { id: U.cata, email: 'cata@acme.test', name: 'Cata', org_id: ORG, org_role: 'member' },
      { id: U.rival, email: 'rival@rival.test', name: 'Rival', org_id: OTHER_ORG, org_role: 'admin' },
      { id: U.solo, email: 'solo@gmail.com', name: 'Solo', org_id: null, org_role: null },
    ],
    meetings: [
      { id: M.ana1, user_id: U.ana, title: 'Client call', status: 'done', capture_mode: 'inhouse_bot', folder: 'Sales Call', folders: [], org_folder_id: F_CLIENTS, start_time: '2026-12-10T10:00:00Z', stage_info: { driveExport: { fileId: 'file-final-123456', link: 'https://drive.google.com/file/d/file-final-123456/view', shareFailed: ['x@acme.test'] } }, share_token: 'tok-secret', shares: [{ email: 'x@y.test', token: 'p' }], reports: [{ category: 'Sales Call', summary: 'S' }] },
      { id: M.ana2, user_id: U.ana, title: 'Interview', status: 'done', capture_mode: 'inhouse_bot', folder: null, folders: [], org_folder_id: F_HIRING, start_time: '2026-12-11T10:00:00Z', stage_info: {}, reports: [] },
      { id: M.beto1, user_id: U.beto, title: 'Unfiled', status: 'done', capture_mode: 'inhouse_bot', folder: null, folders: [], org_folder_id: null, start_time: '2026-12-12T10:00:00Z', stage_info: {}, reports: [] },
      { id: M.rival1, user_id: U.rival, title: 'Rival secret', status: 'done', capture_mode: 'inhouse_bot', folder: 'Clients', folders: ['Clients'], org_folder_id: F_CLIENTS, start_time: '2026-12-12T10:00:00Z', stage_info: {}, reports: [] },
      { id: M.gone, user_id: U.ana, title: 'Deleted', status: 'done', capture_mode: 'inhouse_bot', folder: 'Clients', folders: ['Clients'], org_folder_id: F_CLIENTS, start_time: '2026-12-13T10:00:00Z', stage_info: { deletion: { at: 'x' } }, reports: [] },
      // Named "Clients" in the owner's personal folders only: never a company folder.
      { id: M.personal, user_id: U.ana, title: 'Personal label', status: 'done', capture_mode: 'inhouse_bot', folder: 'Clients', folders: ['Clients'], org_folder_id: null, start_time: '2026-12-14T10:00:00Z', stage_info: {}, reports: [] },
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
      const not = raw.startsWith('not.') ? 'not.' : '', rest = raw.slice(not.length), dot = rest.indexOf('.');
      filters.push({ key, op: not + rest.slice(0, dot), val: rest.slice(dot + 1) });
    }
    return { table, filters };
  };
  const matches = (row, { key, op, val }) => {
    const v = row[key];
    if (op === 'eq') return v !== null && typeof v === 'object' ? JSON.stringify(v) === val : String(v) === val;
    if (op === 'neq') return String(v) !== val;
    if (op === 'is') return val === 'null' ? v == null : String(v) === val;
    if (op === 'in') return val.replace(/^\(|\)$/g, '').split(',').map((s) => s.replace(/^"|"$/g, '')).includes(String(v));
    if (op === 'not.is') return val === 'null' ? v != null : String(v) !== val;
    if (op === 'cs') return Array.isArray(v) && val.replace(/^\{|\}$/g, '').split(',').every((x) => v.includes(x));
    if (op === 'gt') return v != null && String(v) > val;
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
  assert.deepEqual(admin.meetings.map((m) => m.id).sort(), [M.ana1, M.ana2, M.beto1, M.personal].sort(), 'deleted and other-company meetings left out');
  assert.equal(admin.members.length, 4);
  assert.equal(admin.meetings.find((m) => m.id === M.ana1).folder_name, 'Clients');
  const sales = await listOrgMeetings(w.user(U.beto), { database: w.database });
  assert.deepEqual(sales.meetings.map((m) => m.id), [M.ana1], 'the company folder only: a personal "Clients" label opens nothing');
  assert.deepEqual(sales.members, [], 'members list is for admins');
  assert.deepEqual(sales.folders, [{ id: F_CLIENTS, name: 'Clients' }]);
  assert.deepEqual((await listOrgMeetings(w.user(U.beto), { database: w.database, folder: F_HIRING })).meetings, [], 'a folder of another team');
  assert.deepEqual((await listOrgMeetings(w.user(U.beto), { database: w.database, folder: 'Clients' })).meetings, [], 'folders are asked by id');
  assert.deepEqual((await listOrgMeetings(w.user(U.boss), { database: w.database, folder: F_HIRING })).meetings.map((m) => m.id), [M.ana2]);
  assert.deepEqual((await listOrgMeetings(w.user(U.boss), { database: w.database, userId: U.beto })).meetings.map((m) => m.id), [M.beto1]);
  assert.ok(sales.meetings.every((m) => !('share_token' in m) && !('shares' in m) && !('stage_info' in m)));
  // List and detail agree: every listed meeting opens, and the personal label does not open either.
  for (const m of sales.meetings) assert.equal((await accessibleMeeting(w.user(U.beto), m.id, { database: w.database })).access, 'team');
  assert.equal(await accessibleMeeting(w.user(U.beto), M.personal, { database: w.database }), null);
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
  assert.equal(ok.body.meeting.stage_info.driveExport, undefined, 'Drive export details are the owner\'s');
  assert.equal(ok.body.meeting.drive_link, null);
  const asAdmin = res(); await handler(req('boss', { url: '/?id=' + M.ana1 }), asAdmin);
  assert.equal(asAdmin.body.access, 'admin');
  assert.equal(asAdmin.body.meeting.stage_info.driveExport, undefined, 'admins get the link at most, never the details');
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
  const all = [{ id: F_CLIENTS, name: 'Clients' }, { id: F_HIRING, name: 'Hiring' }];
  assert.deepEqual(orgPolicySummary(org, w.user(U.ana)), { isAdmin: false, folderMode: 'manual', externalSharing: true, domains: ['acme.test'], canDownload: false, captureMode: 'bot', folders: all, myFolders: [] });
  assert.deepEqual(orgPolicySummary(org, w.user(U.beto)).myFolders, [{ id: F_CLIENTS, name: 'Clients' }]);
  assert.deepEqual(orgPolicySummary(org, w.user(U.boss)).myFolders, all);
  assert.deepEqual(orgPolicySummary({ ...org, settings: {} }, w.user(U.ana)).folders, [], 'AI mode: no company folders');
});

test('media without download permission: ranged playback only (no save-as, no whole file without Range)', async () => {
  const w = world();
  const streamed = [];
  const handler = createMediaAccessHandler({
    authorize: (r, meetingId) => authorizeLegacyMedia(r, meetingId, null, { database: w.database }),
    mayDownload: (auth, viewer) => downloadAllowed(auth, viewer, { database: w.database }),
    stream: async (_req, response, meeting, kind, { download }) => { streamed.push({ id: meeting.id, kind, download }); response.status(206).end(); },
  });
  const run = async (token, id, { download = false, range = 'bytes=0-', kind = 'recording', method = 'GET' } = {}) => {
    const r = res();
    const q = req(token, { method, url: `/?meetingId=${id}&kind=${kind}${download ? '&download=1' : ''}` });
    if (range) q.headers.range = range;
    await handler(q, r); return r.code;
  };
  assert.equal(await run('ana', M.ana1), 206, 'the owner plays (a <video> always sends Range)');
  assert.equal(await run('ana', M.ana1, { download: true }), 403, 'the owner cannot save: company downloads off');
  assert.equal(await run('ana', M.ana1, { range: null }), 403, 'no Range = the whole file: refused without the permission');
  assert.equal(await run('ana', M.ana1, { range: null, method: 'HEAD' }), 206, 'HEAD carries no bytes');
  assert.equal(await run('ana', M.ana1, { range: null, kind: 'cover' }), 206, 'the cover image is not a download');
  assert.equal(await run('boss', M.ana1, { download: true }), 206, 'admins always can');
  assert.equal(await run('boss', M.ana1, { range: null }), 206);
  assert.equal(await run('beto', M.ana1), 206, 'Sales plays a Clients meeting');
  assert.equal(await run('beto', M.ana1, { download: true }), 403);
  assert.equal(await run('beto', M.ana1, { range: null }), 403);
  assert.equal(await run('cata', M.ana2, { download: true }), 206, 'Cata has a download override');
  assert.equal(await run('cata', M.ana2, { range: null }), 206);
  assert.equal(await run('cata', M.ana1), 401, 'not her folder');
  assert.equal(await run('rival', M.ana1), 401);
  assert.equal(await run('solo', M.ana1), 401);
  assert.deepEqual(streamed.filter((s) => s.download).map((s) => s.id), [M.ana1, M.ana2]);
});

test('dub playback without download permission: ranged only', async () => {
  const w = world();
  const source = fs.readFileSync(new URL('../api/dub.js', import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace('export const config', 'const config').replace('export default async function handler', 'async function handler');
  const upstream = [];
  const context = vm.createContext({
    URL, Buffer, console,
    process: { env: { ELEVENLABS_API_KEY: 'test-only' } },
    sb: (path, opts) => w.database(path, opts), parseCookies: (r) => Object.fromEntries(String(r.headers?.cookie || '').split(';').filter(Boolean).map((c) => c.trim().split('='))),
    isRtmsDeleting: () => false, authorizedShare: async () => null, authorizedRtmsMedia: async () => null,
    downloadAllowed: (auth, viewer) => downloadAllowed(auth, viewer, { database: w.database }),
    fetch: async (url, init) => { upstream.push(init.headers.Range || null); return { ok: true, status: init.headers.Range ? 206 : 200, headers: new Headers({ 'content-type': 'video/mp4' }), arrayBuffer: async () => new ArrayBuffer(4) }; },
  });
  vm.runInContext(source, context);
  w.tables.meetings[0].dubs = { es: { id: 'dub-fixture' } };
  const run = async (headers) => { const r = res(); await context.handler(req('ana', { url: `/?meetingId=${M.ana1}&lang=es`, headers: { cookie: 'om_session=ana', ...headers } }), r); return r.code; };
  assert.equal(await run({ range: 'bytes=0-1023' }), 206, 'playing seeks by range as before');
  assert.equal(await run({}), 403, 'no Range = the whole dubbed file');
  assert.deepEqual(upstream, ['bytes=0-1023'], 'the refused request never reached ElevenLabs');
  w.org().settings = { ...w.org().settings, downloadsDefault: true };
  assert.equal(await run({}), 200, 'with the permission, unchanged');
});

test('folders: manual mode files one company folder, from your teams (admins from all); AI mode stays free', async () => {
  const w = world();
  const handler = createMeetingFolderHandler({ database: w.database });
  const post = async (token, body) => { const r = res(); await handler(req(token, { method: 'POST', body }), r); return r; };
  assert.equal((await post('ana', { meetingId: M.ana1, folderId: F_HIRING })).code, 403, 'Ana is in no team');
  assert.equal((await post('ana', { meetingId: M.ana1, folderId: null })).code, 200, 'unfiling is always allowed');
  assert.equal(w.tables.meetings[0].org_folder_id, null);
  const admin = await post('boss', { meetingId: M.ana1, folderId: F_HIRING });
  assert.equal(admin.code, 200);
  assert.deepEqual([admin.body.folderId, admin.body.folderName], [F_HIRING, 'Hiring'], 'admins file any member meeting');
  assert.equal(w.tables.meetings[0].org_folder_id, F_HIRING);
  assert.equal(w.tables.meetings[0].folder, 'Sales Call', 'the personal folder is left alone');
  assert.equal((await accessibleMeeting(w.user(U.cata), M.ana1, { database: w.database })).access, 'team', 'Talent reads it now');
  assert.equal(await accessibleMeeting(w.user(U.beto), M.ana1, { database: w.database }), null, 'Sales no longer does');
  const older = await post('beto', { meetingId: M.beto1, folders: ['clients'] });
  assert.equal(older.code, 200, 'older clients send the name: own meeting, own team folder');
  assert.equal(w.tables.meetings[2].org_folder_id, F_CLIENTS);
  assert.equal((await post('beto', { meetingId: M.beto1, folderId: 'f_unknown01' })).code, 403);
  assert.equal((await post('beto', { meetingId: M.beto1, folderId: 7 })).code, 400);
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
  const ok = await call({ action: 'savePolicies', downloadsDefault: true, externalSharing: false });
  assert.equal(ok.body.settings.downloadsDefault, true);
  assert.equal(ok.body.settings.externalSharing, false);
  assert.equal((await call({ action: 'nope' })).body.error, 'unknown_action');
});

test('admin console: capture mode (bot default, hybrid, extension) and the minutes to wait are validated and saved', async () => {
  const w = world();
  const handler = createOrgAdminHandler({ database: w.database, env: {}, mutationGuard: () => {} });
  const call = async (body) => { const r = res(); await handler(req('boss', { method: 'POST', body: { action: 'savePolicies', ...body } }), r); return r; };
  const before = await call({});
  assert.equal(before.body.settings.captureMode, 'bot', 'no choice yet = bot (modo Read.ai)');
  assert.equal(before.body.settings.hybridWaitMin, 2);
  assert.equal((await call({ captureMode: 'robot' })).body.error, 'invalid_capture_mode');
  for (const bad of [0, 11, 2.5, 'x']) assert.equal((await call({ hybridWaitMin: bad })).body.error, 'invalid_wait', String(bad));
  const ext = await call({ captureMode: 'extension', hybridWaitMin: 5 });
  assert.equal(ext.code, 200);
  assert.equal(ext.body.settings.captureMode, 'extension');
  assert.equal(ext.body.settings.hybridWaitMin, 5);
  assert.equal((await call({ downloadsDefault: true })).body.settings.captureMode, 'extension', 'other policies keep it');
  assert.equal((await call({ captureMode: 'bot' })).body.settings.captureMode, 'bot');
  const member = await (async () => { const r = res(); await handler(req('ana', { method: 'POST', body: { action: 'savePolicies', captureMode: 'hybrid' } }), r); return r; })();
  assert.equal(member.code, 403, 'only the company admin');
});

test('Drive copy: OctoMeet sets the shared drive, company admins only switch it on and off', async () => {
  const w = world();
  const handler = createOrgAdminHandler({ database: w.database, env: {}, mutationGuard: () => {} });
  const call = async (body) => { const r = res(); await handler(req('boss', { method: 'POST', body: { action: 'savePolicies', ...body } }), r); return r; };
  const DRIVE = '0AFixtureSharedDrive9';
  assert.equal((await call({ driveExport: { enabled: true } })).body.error, 'drive_not_configured');
  const sneaky = await call({ driveExport: { enabled: true, sharedDriveId: DRIVE } });
  assert.equal(sneaky.code, 403);
  assert.equal(sneaky.body.error, 'drive_managed_by_octomeet');
  assert.equal(w.org().settings.driveExport, undefined, 'nothing saved');
  // OctoMeet (internal /api/admin/orgs) connects the drive.
  await updateSettings(ORG, (s) => ({ ...s, driveExport: { enabled: false, sharedDriveId: DRIVE, shareAttendees: false } }), { database: w.database });
  const on = await call({ driveExport: { enabled: true, shareAttendees: true } });
  assert.equal(on.code, 200);
  assert.deepEqual(w.org().settings.driveExport, { enabled: true, sharedDriveId: DRIVE, shareAttendees: true }, 'the drive id is kept');
  assert.equal((await call({ driveExport: { enabled: false, sharedDriveId: DRIVE } })).code, 200, 'echoing the same id is fine');
  assert.equal((await call({ driveExport: { sharedDriveId: '0AnotherSharedDrive99' } })).body.error, 'drive_managed_by_octomeet');
  assert.equal((await call({ driveExport: { sharedDriveId: '' } })).body.error, 'drive_managed_by_octomeet', 'nor cleared');
  assert.equal(w.org().settings.driveExport.sharedDriveId, DRIVE);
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
  const patches = [];
  const database = async (path, opts) => {
    if (opts?.method === 'PATCH') {
      patches.push(decodeURIComponent(path));
      if (!raced) { raced = true; Object.assign(w.org(), { settings: { ...w.org().settings, externalSharing: false }, settings_version: 1 }); } // another admin saved first
    }
    return w.database(path, opts);
  };
  await updateSettings(ORG, (s) => ({ ...s, downloadsDefault: true }), { database });
  assert.equal(w.org().settings.downloadsDefault, true);
  assert.equal(w.org().settings.externalSharing, false, 'the other admin change survives');
  assert.equal(w.org().settings_version, 2);
  assert.deepEqual(patches.map((p) => p.split('?')[1]), [`id=eq.${ORG}&settings_version=eq.0`, `id=eq.${ORG}&settings_version=eq.1`], 'the version, not the JSON, is compared');
  // Always busy: gives up with 409 after three tries.
  const busy = async (path, opts) => (opts?.method === 'PATCH' ? [] : w.database(path, opts));
  await assert.rejects(updateSettings(ORG, (s) => s, { database: busy }), (e) => e.status === 409);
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
  assert.equal(folderVisibleTo(s, F_CLIENTS, 'beto@acme.test'), true);
  assert.equal(folderVisibleTo(s, 'Clients', 'beto@acme.test'), false, 'by id, never by name');
  assert.equal(folderVisibleTo(s, F_HIRING, 'beto@acme.test'), false);
  assert.equal(folderVisibleTo(s, null, 'beto@acme.test'), false);
  assert.deepEqual(foldersFor(s, 'nobody@acme.test').map((f) => f.name), []);
  assert.deepEqual(foldersFor(s, 'nobody@acme.test', true).map((f) => f.name), ['Clients', 'Hiring']);
});

test('removing someone: free plan, auto-join off, default bot name, future scheduled meetings skipped', async () => {
  const w = world();
  const id = (n) => `0e000000-0000-4000-8000-00000000000${n}`;
  w.tables.meetings.push(
    { id: id(1), user_id: U.beto, title: 'Tomorrow', status: 'scheduled', start_time: FUTURE, org_primary_id: null, stage_info: {} },
    { id: id(2), user_id: U.beto, title: 'Following a colleague', status: 'scheduled', start_time: FUTURE, org_primary_id: M.ana1, stage_info: {} },
    { id: id(3), user_id: U.beto, title: 'Already started', status: 'joining', start_time: '2026-12-16T09:00:00Z', org_primary_id: null, stage_info: {} },
    { id: id(4), user_id: U.beto, title: 'Stale schedule', status: 'scheduled', start_time: '2026-12-01T09:00:00Z', org_primary_id: null, stage_info: {} },
    { id: id(5), user_id: U.ana, title: 'Someone else', status: 'scheduled', start_time: FUTURE, org_primary_id: null, stage_info: {} },
  );
  const handedOff = [];
  const handler = createOrgAdminHandler({ database: w.database, env: {}, mutationGuard: () => {}, handOff: async (mid) => { handedOff.push(mid); }, now: () => Date.parse('2026-12-16T12:00:00Z') });
  const r = res(); await handler(req('boss', { method: 'POST', body: { action: 'removeMember', email: 'beto@acme.test' } }), r);
  assert.equal(r.code, 200);
  const beto = w.user(U.beto);
  assert.deepEqual([beto.org_id, beto.org_role, beto.plan, beto.auto_join, beto.notetaker_name], [null, null, 'free', false, 'OctoMeet AI']);
  const status = (n) => { const m = w.tables.meetings.find((x) => x.id === id(n)); return [m.status, m.error || null]; };
  assert.deepEqual(status(1), ['skipped', 'removed_from_company']);
  assert.deepEqual(status(2), ['skipped', 'removed_from_company']);
  assert.deepEqual(status(3), ['joining', null], 'a meeting already under way is left alone');
  assert.deepEqual(status(4), ['scheduled', null], 'only future meetings');
  assert.deepEqual(status(5), ['scheduled', null], 'other people untouched');
  assert.deepEqual(handedOff, [id(1)], 'colleagues following their meeting keep a bot; followers need no hand-off');
  // A failed hand-off never fails the removal.
  const w2 = world();
  w2.tables.meetings.push({ id: id(1), user_id: U.beto, status: 'scheduled', start_time: FUTURE, org_primary_id: null, stage_info: {} });
  const flaky = createOrgAdminHandler({ database: w2.database, env: {}, mutationGuard: () => {}, handOff: async () => { throw new Error('down'); } });
  const r2 = res(); await flaky(req('boss', { method: 'POST', body: { action: 'removeMember', email: 'beto@acme.test' } }), r2);
  assert.equal(r2.code, 200);
  assert.equal(w2.user(U.beto).org_id, null);
});

test('caps: saving past a limit answers 400 and changes nothing (never a silent cut)', async () => {
  const w = world();
  const handler = createOrgAdminHandler({ database: w.database, env: {}, mutationGuard: () => {} });
  const call = async (body) => { const r = res(); await handler(req('boss', { method: 'POST', body }), r); return r; };
  const before = JSON.stringify(w.org().settings);
  const teams = Array.from({ length: 51 }, (_, i) => ({ name: `Team ${i}`, members: [] }));
  const many = await call({ action: 'saveTeams', teams });
  assert.deepEqual([many.code, many.body.error], [400, 'too_many_teams']);
  const folders = Array.from({ length: 101 }, (_, i) => ({ name: `Folder ${i}`, teams: [] }));
  assert.equal((await call({ action: 'saveFolders', folderMode: 'manual', folders })).body.error, 'too_many_folders');
  const crowd = Array.from({ length: 501 }, (_, i) => `p${i}@acme.test`);
  assert.equal((await call({ action: 'saveTeams', teams: [{ name: 'Everyone', members: crowd }] })).body.error, 'too_many_team_members');
  assert.equal(JSON.stringify(w.org().settings), before, 'nothing saved');
  assert.equal((await call({ action: 'saveTeams', teams: teams.slice(0, 50) })).code, 200, 'exactly at the limit is fine');
  // Removed people and per-person overrides.
  const full = world();
  full.org().settings = { ...full.org().settings, removed: Array.from({ length: 2000 }, (_, i) => `gone${i}@acme.test`) };
  const h2 = createOrgAdminHandler({ database: full.database, env: {}, mutationGuard: () => {} });
  const rm = res(); await h2(req('boss', { method: 'POST', body: { action: 'removeMember', email: 'beto@acme.test' } }), rm);
  assert.deepEqual([rm.code, rm.body.error], [400, 'too_many_removed']);
  assert.equal(full.org().settings.removed.length, 2000);
  const crowded = world();
  crowded.org().settings = { ...crowded.org().settings, members: Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`m${i}@acme.test`, { download: true }])) };
  const h3 = createOrgAdminHandler({ database: crowded.database, env: {}, mutationGuard: () => {} });
  const ov = res(); await h3(req('boss', { method: 'POST', body: { action: 'updateMember', email: 'ana@acme.test', download: true } }), ov);
  assert.deepEqual([ov.code, ov.body.error], [400, 'too_many_overrides']);
  // Reads stay defensive: an oversized stored row is cut, never an error.
  assert.equal(normalizeSettings({ teams: teams }).teams.length, 50);
});

test('company lists query members 100 ids at a time', async () => {
  const w = world();
  for (let i = 0; i < 230; i++) w.tables.app_users.push({ id: `0f000000-0000-4000-8000-${String(i).padStart(12, '0')}`, email: `p${i}@acme.test`, name: `P${i}`, org_id: ORG, org_role: 'member' });
  const lists = [];
  const database = async (path, opts) => { const p = decodeURIComponent(path); if (p.startsWith('meetings?user_id=in.(')) lists.push(p.split('user_id=in.(')[1].split(')')[0].split(',').length); return w.database(path, opts); };
  const all = await listOrgMeetings(w.user(U.boss), { database });
  assert.deepEqual(lists, [100, 100, 34]);
  assert.deepEqual(all.meetings.map((m) => m.id), [M.personal, M.beto1, M.ana2, M.ana1], 'merged newest first');
  assert.equal((await listOrgMeetings(w.user(U.boss), { database, limit: 2 })).meetings.length, 2);
});

test('deploy order: before the migration (no settings, settings_version or org_folder_id) nothing breaks', async () => {
  const w = world({ folderMode: 'ai' });
  for (const o of w.tables.organizations) { delete o.settings; delete o.settings_version; }
  for (const m of w.tables.meetings) delete m.org_folder_id;
  const queries = [];
  const database = async (path, opts) => {
    const p = decodeURIComponent(path);
    queries.push(p);
    const cols = (p.split('select=')[1] || '').split('&')[0].split(',');
    if ((p.startsWith('organizations?') && (cols.includes('settings') || p.includes('settings->'))) || (p.startsWith('meetings?') && (cols.includes('org_folder_id') || p.includes('org_folder_id=')))) {
      throw Object.assign(new Error('Supabase 400: 42703'), { code: '42703', status: 400 });
    }
    return w.database(path, opts);
  };
  const db = { database };
  const org = await loadOrg(ORG, db);
  assert.equal(org.id, ORG);
  assert.equal(org.settings, undefined);
  assert.equal((await resolveOrg(database, w.user(U.ana))).org.id, ORG, 'sign-in still finds the company');
  assert.equal((await accessForEmail('new@acme.test', { database: async (p, o) => (p.startsWith('app_access') ? [] : database(p, o)), env: {} })).allowed, true);
  assert.equal((await accessibleMeeting(w.user(U.boss), M.ana1, db)).access, 'admin');
  assert.equal(await accessibleMeeting(w.user(U.beto), M.ana1, db), null);
  const list = await listOrgMeetings(w.user(U.boss), db);
  assert.equal(list.meetings.length, 4, 'admins still list every member meeting');
  assert.deepEqual((await listOrgMeetings(w.user(U.beto), db)).meetings, []);
  const detail = res(); await createOrgMeetingsHandler(db)(req('boss', { url: '/?id=' + M.ana1 }), detail);
  assert.equal(detail.code, 200);
  const folder = res(); await createMeetingFolderHandler(db)(req('ana', { method: 'POST', body: { meetingId: M.ana1, folders: ['Mine'] } }), folder);
  assert.equal(folder.code, 200, 'personal folders keep working');
  const share = await ownerSharePolicy(U.ana, db);
  assert.equal(share.externalAllowed, true, 'no policy yet: sharing as before');
  assert.equal(await downloadAllowed({ access: 'owner', meeting: w.tables.meetings[0] }, w.user(U.ana), db), false, 'company members: off by default, same as an empty settings row');
  const consoleGet = res(); await createOrgAdminHandler({ database, env: {}, mutationGuard: () => {} })(req('boss'), consoleGet);
  assert.equal(consoleGet.code, 200, 'the admin console opens');
  // Any other database error is not swallowed.
  const down = async () => { throw Object.assign(new Error('Supabase 503'), { code: 'DATABASE_REQUEST_FAILED', status: 503 }); };
  await assert.rejects(loadOrg(ORG, { database: down }));
  assert.ok(queries.some((q) => q.includes('select=') && q.startsWith('organizations?')));
});

test('migration: idempotent, adds settings, settings_version and meetings.org_folder_id with checks', async () => {
  const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated;
    create table app_users(id uuid primary key, email text, plan text, notetaker_name text);
    create table meetings(id uuid primary key default gen_random_uuid(), user_id uuid, start_time timestamptz, folder text, folders jsonb);`);
  await db.exec(fs.readFileSync(new URL('../migrations/20261202_organizations.sql', import.meta.url), 'utf8'));
  const sql = fs.readFileSync(new URL('../migrations/20261216_org_settings.sql', import.meta.url), 'utf8');
  await db.exec(sql); await db.exec(sql);
  const org = (await db.query(`insert into organizations(name, domains) values ('Acme', array['acme.test']) returning settings, settings_version`)).rows[0];
  assert.deepEqual(org, { settings: {}, settings_version: 0 });
  await assert.rejects(db.query(`update organizations set settings = '[]'::jsonb`), /organizations_settings_object/);
  await db.query(`insert into meetings(org_folder_id) values ('f_clients01'), (null)`);
  await assert.rejects(db.query(`insert into meetings(org_folder_id) values ('Clients')`), /meetings_org_folder_id_format/);
  await db.close();
});

test('deploy order: the internal company list (/api/admin/orgs) opens before the settings migration', async () => {
  const { withoutColumn } = await import('../api/lib/supa.js');
  const { driveSettings } = await import('../api/lib/drive-export.js');
  const source = fs.readFileSync(new URL('../api/admin/orgs.js', import.meta.url), 'utf8')
    .replace(/^import [\s\S]*?;\r?\n/gm, '').replace('export default async function handler', 'async function handler');
  const selects = [];
  const context = vm.createContext({
    Set, console, encodeURIComponent, withoutColumn, driveSettings, ORG_POOL_FIELDS: 'id,name', usageSummary: () => null, poolStateForOrg: async () => null,
    currentUser: async () => ({ id: 'internal' }), isInternalAccount: () => true,
    sb: async (path) => {
      selects.push(path);
      if (path.includes('settings,')) throw Object.assign(new Error('Supabase 400: 42703'), { code: '42703', status: 400 });
      return [{ id: ORG, name: 'Acme', domains: ['acme.test'] }];
    },
  });
  vm.runInContext(source, context);
  const r = res(); await context.handler({ method: 'GET', headers: {} }, r);
  assert.equal(r.code, 200);
  assert.equal(r.body.orgs[0].name, 'Acme');
  assert.deepEqual(r.body.orgs[0].drive_export, { enabled: false, sharedDriveId: '', shareAttendees: false });
  assert.equal(selects.length, 2, 'retried once without the column');
});
