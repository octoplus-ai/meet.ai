// Copy of each recording to the client's Google Shared Drive: the Cloudflare Worker/Workflow logic
// (cloudflare/drive-export/src, run here with a fake step, fake R2 and a mocked Drive) and the app side
// (queue from the cron, signed callback, retention grace, owner-only link). No network, no Google, no R2.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { Readable } from 'node:stream';
import * as workerSign from '../cloudflare/drive-export/src/sign.js';
import { googleToken, resetTokenCache, parseServiceAccount, DRIVE_SCOPE } from '../cloudflare/drive-export/src/google-auth.js';
import { validateParams, nextOffset, chunkRange, runExport, startOrStatus, uploadChunk, qs, findOne, createSession } from '../cloudflare/drive-export/src/export.js';
import { signBody, verifyBody, parseDriveId, driveSettings, exportFileName, queueDriveExports, recordDriveExport, exportHoldsVideo, driveExportMembers, DRIVE_GRACE_HOURS, SIGNATURE_HEADER } from '../api/lib/drive-export.js';
import { createCallbackHandler } from '../api/drive-export/callback.js';
import { expireOldVideos } from '../api/lib/video-retention.js';
import { serializeLegacyMedia } from '../api/lib/legacy-media.js';

const SECRET = 'fixture-hmac-secret';
const M = '22222222-2222-4222-8222-222222222222', U = '11111111-1111-4111-8111-111111111111', U2 = '44444444-4444-4444-8444-444444444444';
const C = '33333333-3333-4333-8333-333333333333', ORG = '55555555-5555-4555-8555-555555555555';
const DRIVE_ID = '0AFixtureSharedDrive9';
const KEY = `recordings/${U}/${M}.mp4`;
const NOW = Date.parse('2026-12-16T12:00:00Z');

test('HMAC: the Worker and the app sign and verify each other; wrong secret, edits and old timestamps fail', async () => {
  const body = JSON.stringify({ meetingId: M });
  const fromWorker = await workerSign.signBody(SECRET, body, NOW);
  assert.equal(verifyBody(SECRET, body, fromWorker, NOW), true);
  const fromApp = signBody(SECRET, body, NOW);
  assert.equal(await workerSign.verifyBody(SECRET, body, fromApp, NOW), true);
  assert.equal(fromApp, fromWorker, 'same format on both sides');
  assert.equal(verifyBody('other', body, fromApp, NOW), false);
  assert.equal(verifyBody(SECRET, body + ' ', fromApp, NOW), false);
  assert.equal(verifyBody(SECRET, body, fromApp, NOW + 301000), false);
  assert.equal(await workerSign.verifyBody(SECRET, body, fromApp, NOW - 301000), false);
  assert.equal(verifyBody(SECRET, body, 'garbage', NOW), false);
  assert.equal(verifyBody('', body, fromApp, NOW), false);
});

test('service account: RS256 JWT with the drive scope, token cached in memory, errors surface', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = JSON.stringify({ client_email: 'recordings@octomeet-fixture.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), token_uri: 'https://oauth2.googleapis.com/token' });
  assert.throws(() => parseServiceAccount('{"client_email":"x"}'), /google_sa_key_invalid/);
  resetTokenCache();
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return { ok: true, json: async () => ({ access_token: 'ya29.fixture', expires_in: 3600 }) }; };
  assert.equal(await googleToken({ GOOGLE_SA_KEY: key }, { fetchImpl, now: () => NOW }), 'ya29.fixture');
  assert.equal(await googleToken({ GOOGLE_SA_KEY: key }, { fetchImpl, now: () => NOW + 60000 }), 'ya29.fixture');
  assert.equal(calls.length, 1, 'cached until close to expiry');
  const form = new URLSearchParams(calls[0].init.body);
  assert.equal(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
  const [h, p, s] = form.get('assertion').split('.');
  const claims = JSON.parse(Buffer.from(p, 'base64url'));
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { alg: 'RS256', typ: 'JWT' });
  assert.equal(claims.iss, 'recordings@octomeet-fixture.iam.gserviceaccount.com');
  assert.equal(claims.scope, DRIVE_SCOPE); assert.equal(claims.aud, 'https://oauth2.googleapis.com/token');
  assert.equal(claims.exp - claims.iat, 3600);
  assert.equal(createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, Buffer.from(s, 'base64url')), true);
  resetTokenCache();
  await assert.rejects(googleToken({ GOOGLE_SA_KEY: key }, { fetchImpl: async () => ({ ok: false, status: 400 }), now: () => NOW }), /google_token_400/);
  resetTokenCache();
});

test('Worker params: only own recordings, emails and drive ids; readers deduplicated without the owner', () => {
  const ok = validateParams({ meetingId: M, r2Key: `recordings/${U}/${M}.webm`, sharedDriveId: DRIVE_ID, ownerEmail: 'Ana@Acme.test', ownerName: 'Ana', fileName: '2026-12-15 Plan.webm', shareWith: ['beto@acme.test', 'BETO@acme.test', 'ana@acme.test'] });
  assert.equal(ok.contentType, 'video/webm'); assert.equal(ok.ownerEmail, 'ana@acme.test');
  assert.deepEqual(ok.shareWith, ['beto@acme.test']);
  for (const bad of [{ r2Key: `recordings/${U}/${M}-audio.m4a` }, { r2Key: '../etc/passwd' }, { sharedDriveId: 'x' }, { ownerEmail: "a'b@acme.test" }, { meetingId: 'nope' }, { shareWith: Array(21).fill('b@acme.test') }]) {
    assert.throws(() => validateParams({ meetingId: M, r2Key: KEY, sharedDriveId: DRIVE_ID, ownerEmail: 'ana@acme.test', ...bad }), /invalid_params/);
  }
  assert.equal(qs("o'neil"), "'o\\'neil'");
  assert.equal(nextOffset('bytes=0-42'), 43); assert.equal(nextOffset(null), 0);
  assert.deepEqual(chunkRange(0, 100, 64), { start: 0, end: 64, header: 'bytes 0-63/100' });
  assert.deepEqual(chunkRange(64, 100, 64), { start: 64, end: 100, header: 'bytes 64-99/100' });
});

// ---- a fake Drive + R2 + Workflow step ----
function fakeDrive({ existingFile = null, existingFolder = null, shareStatus = 200, dropHalfOnce = true } = {}) {
  const state = { received: Buffer.alloc(0), size: 0, folders: [], permissions: [], sessions: [], callbacks: [], queries: [], dropped: false };
  const res = (status, body, headers = {}) => ({ status, ok: status >= 200 && status < 300, headers: new Headers(headers), json: async () => body });
  const fetch = async (url, init = {}) => {
    const u = new URL(url), method = init.method || 'GET';
    if (u.href.startsWith('https://app.example.test/')) {
      state.callbacks.push({ body: init.body, signature: init.headers[SIGNATURE_HEADER] });
      return res(200, { ok: true });
    }
    if (u.pathname === '/drive/v3/files' && method === 'GET') {
      const q = u.searchParams.get('q'); state.queries.push(q);
      assert.equal(u.searchParams.get('driveId'), DRIVE_ID); assert.equal(u.searchParams.get('supportsAllDrives'), 'true');
      if (q.includes('octomeetMeeting')) return res(200, { files: existingFile ? [existingFile] : [] });
      return res(200, { files: existingFolder ? [{ id: existingFolder }] : [] });
    }
    if (u.pathname === '/drive/v3/files' && method === 'POST') {
      const body = JSON.parse(init.body); state.folders.push(body);
      return res(200, { id: 'folder-new-1234' });
    }
    if (/\/permissions$/.test(u.pathname)) {
      assert.equal(u.searchParams.get('sendNotificationEmail'), 'false');
      state.permissions.push({ file: u.pathname.split('/')[4], ...JSON.parse(init.body) });
      return res(shareStatus, {});
    }
    if (u.pathname === '/upload/drive/v3/files') {
      assert.equal(u.searchParams.get('uploadType'), 'resumable');
      state.size = Number(init.headers['x-upload-content-length']);
      state.sessions.push({ meta: JSON.parse(init.body), type: init.headers['x-upload-content-type'] });
      return res(200, {}, { location: 'https://www.googleapis.com/upload/session-abc' });
    }
    if (u.href === 'https://www.googleapis.com/upload/session-abc' && method === 'PUT') {
      const range = init.headers['content-range'];
      const done = () => res(201, { id: 'file-final-123456', webViewLink: 'https://drive.google.com/file/d/file-final-123456/view' });
      const progress = () => res(308, {}, state.received.length ? { range: `bytes=0-${state.received.length - 1}` } : {});
      if (range.startsWith('bytes */')) return state.received.length === state.size ? done() : progress();
      const [, start] = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range).map(Number);
      assert.equal(start, state.received.length, 'chunks resume exactly where Drive stands');
      let chunk = Buffer.from(init.body);
      if (dropHalfOnce && !state.dropped && state.received.length > 0) { state.dropped = true; chunk = chunk.subarray(0, 128 * 1024); } // Drive kept fewer bytes than sent
      state.received = Buffer.concat([state.received, chunk]);
      return state.received.length === state.size ? done() : progress();
    }
    throw new Error('unexpected ' + method + ' ' + url);
  };
  return { state, fetch };
}
function fakeStep() {
  const names = [];
  return { names, do: async (name, config, fn) => { assert.ok(config.retries.limit > 0); assert.ok(!names.includes(name), 'step names are unique'); names.push(name); return fn(); } };
}
const fakeR2 = (data) => ({
  head: async (key) => (key === KEY ? { size: data.length } : null),
  get: async (key, { range }) => (key === KEY ? { arrayBuffer: async () => data.subarray(range.offset, range.offset + range.length) } : null),
});
const ctxFor = (drive, data, extra = {}) => ({
  env: { APP_CALLBACK_URL: 'https://app.example.test/api/drive-export/callback', EXPORT_HMAC_SECRET: SECRET },
  r2: fakeR2(data), fetch: drive.fetch, token: async () => 'tok', now: () => NOW, chunk: 256 * 1024,
  fail: (message) => Object.assign(new Error(message), { nonRetryable: true }), ...extra,
});
const params = { meetingId: M, r2Key: KEY, sharedDriveId: DRIVE_ID, ownerEmail: 'ana@acme.test', ownerName: 'Ana Pérez', fileName: '2026-12-15 Weekly.mp4', shareWith: ['beto@acme.test'] };

test('Workflow: folder per person, owner as reader, resumable upload in chunks that resumes from what Drive kept, signed callback', async () => {
  const data = Buffer.from(Array.from({ length: 700 * 1024 }, (_, i) => i % 251));
  const drive = fakeDrive(), step = fakeStep();
  const out = await runExport(params, step, ctxFor(drive, data));
  assert.ok(drive.state.received.equals(data), 'the uploaded bytes are the recording, in order');
  assert.deepEqual(drive.state.folders, [{ name: 'Ana Pérez', mimeType: 'application/vnd.google-apps.folder', parents: [DRIVE_ID], appProperties: { octomeetOwner: 'ana@acme.test' } }]);
  assert.deepEqual(drive.state.sessions, [{ meta: { name: '2026-12-15 Weekly.mp4', parents: ['folder-new-1234'], appProperties: { octomeetMeeting: M } }, type: 'video/mp4' }]);
  assert.deepEqual(drive.state.permissions, [
    { file: 'folder-new-1234', type: 'user', role: 'reader', emailAddress: 'ana@acme.test' },
    { file: 'file-final-123456', type: 'user', role: 'reader', emailAddress: 'beto@acme.test' },
  ]);
  assert.deepEqual(out, { meetingId: M, fileId: 'file-final-123456', link: 'https://drive.google.com/file/d/file-final-123456/view', shareFailed: [] });
  assert.ok(step.names.filter((n) => n.startsWith('upload chunk')).length >= 4, '700 KB in 256 KB chunks plus the partial one');
  assert.equal(drive.state.callbacks.length, 1);
  assert.equal(verifyBody(SECRET, drive.state.callbacks[0].body, drive.state.callbacks[0].signature, NOW), true);
  assert.deepEqual(JSON.parse(drive.state.callbacks[0].body), out);
});

test('Workflow: an upload that already finished is never duplicated; refused shares are reported, not fatal', async () => {
  const drive = fakeDrive({ existingFile: { id: 'file-old-123456', webViewLink: 'https://drive.google.com/file/d/file-old-123456/view' }, shareStatus: 403 });
  const step = fakeStep();
  const out = await runExport(params, step, ctxFor(drive, Buffer.alloc(10)));
  assert.equal(drive.state.sessions.length, 0); assert.equal(drive.state.folders.length, 0);
  assert.deepEqual(step.names, ['find existing file', 'share with beto@acme.test', 'tell the app']);
  assert.equal(out.fileId, 'file-old-123456'); assert.deepEqual(out.shareFailed, ['beto@acme.test']);
  // An existing person folder is reused.
  const again = fakeDrive({ existingFolder: 'folder-old-1234' });
  await runExport({ ...params, shareWith: [] }, fakeStep(), ctxFor(again, Buffer.alloc(1000)));
  assert.equal(again.state.folders.length, 0); assert.deepEqual(again.state.sessions[0].meta.parents, ['folder-old-1234']);
});

test('Workflow: missing recording or an expired session stop without useless retries', async () => {
  const drive = fakeDrive();
  await assert.rejects(runExport({ ...params, r2Key: `recordings/${U}/${C}.mp4` }, fakeStep(), ctxFor(drive, Buffer.alloc(10))), (e) => e.nonRetryable && e.message === 'recording_missing');
  const gone = async () => ({ status: 404, ok: false, headers: new Headers() });
  await assert.rejects(uploadChunk(ctxFor({ fetch: gone }, Buffer.alloc(10)), 'https://www.googleapis.com/upload/session-abc', KEY, 10), (e) => e.nonRetryable && e.message === 'upload_session_expired');
});

test('POST /export: one instance per meeting; finished ones report their file, failed ones restart', async () => {
  const created = [], restarted = [];
  let status = null;
  const binding = {
    get: async (id) => { if (!status) throw new Error('not found'); return { id, status: async () => status, restart: async () => { restarted.push(id); } }; },
    create: async (opts) => { created.push(opts); },
  };
  assert.deepEqual(await startOrStatus(binding, params), { state: 'queued' });
  assert.equal(created[0].id, M); assert.equal(created[0].params.contentType, 'video/mp4');
  status = { status: 'running' };
  assert.deepEqual(await startOrStatus(binding, params), { state: 'running' });
  status = { status: 'complete', output: { fileId: 'file-final-123456', link: 'https://drive.google.com/file/d/x/view', shareFailed: [] } };
  assert.deepEqual(await startOrStatus(binding, params), { state: 'complete', fileId: 'file-final-123456', link: 'https://drive.google.com/file/d/x/view', shareFailed: [] });
  status = { status: 'errored', error: { message: 'drive_404' } };
  assert.deepEqual(await startOrStatus(binding, params), { state: 'restarted', error: 'drive_404' });
  assert.deepEqual(restarted, [M]); assert.equal(created.length, 1);
  await assert.rejects(startOrStatus(binding, { ...params, r2Key: 'x' }), /invalid_params/);
});

test('company setting: drive id or pasted link; off without an id; file names lead with the date', () => {
  assert.equal(parseDriveId(`https://drive.google.com/drive/folders/${DRIVE_ID}?usp=sharing`), DRIVE_ID);
  assert.equal(parseDriveId(DRIVE_ID), DRIVE_ID);
  assert.equal(parseDriveId('nope'), null);
  assert.deepEqual(driveSettings({ settings: { folderMode: 'ai', driveExport: { enabled: true, sharedDriveId: DRIVE_ID } } }), { enabled: true, sharedDriveId: DRIVE_ID, shareAttendees: false });
  assert.equal(driveSettings({ settings: { driveExport: { enabled: true } } }).enabled, false);
  assert.equal(driveSettings({ usage_alerts: { driveExport: { enabled: true, sharedDriveId: DRIVE_ID } } }).enabled, false, 'the old unshipped location is ignored');
  assert.equal(driveSettings({}).enabled, false);
  assert.equal(exportFileName({ start_time: '2026-12-15T23:00:00+00:00', title: 'Liliana / Demetrio: plan' }), '2026-12-15 Liliana Demetrio plan.mp4');
  assert.equal(exportFileName({ title: '' }, 'webm'), 'OctoMeet recording.webm');
});

// ---- app side, with a recording database fake ----
const R2 = { R2_ACCOUNT_ID: 'a'.repeat(32), R2_BUCKET: 'octomeet-recordings' };
const recUrl = (user, id, ext = 'mp4') => `https://${R2.R2_BUCKET}.${R2.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/recordings/${user}/${id}.${ext}`;
function appDb({ rows = [], copies = [] } = {}) {
  const patches = [], queries = [];
  const database = async (path, opts = {}) => {
    queries.push(path);
    if (opts.method === 'PATCH') { patches.push({ path: decodeURIComponent(path), body: opts.body }); return []; }
    if (path.startsWith('organizations?')) return [{ id: ORG, name: 'Acme', domains: ['acme.test'], settings: { driveExport: { enabled: true, sharedDriveId: DRIVE_ID, shareAttendees: true } } }];
    if (path.startsWith('app_users?org_id=in.')) return [{ id: U, email: 'ana@acme.test', name: 'Ana', org_id: ORG }, { id: U2, email: 'beto@acme.test', name: 'Beto', org_id: ORG }];
    if (path.startsWith('app_users?id=in.')) return [{ email: 'beto@acme.test' }];
    if (path.includes('orgSource->>meetingId')) return copies;
    if (path.startsWith('meetings?id=eq.')) return rows.filter((r) => path.includes(r.id));
    if (path.includes('stage_info->driveExport=is.null')) return rows;
    return [];
  };
  return { database, patches, queries };
}
const row = (patch = {}) => ({ id: M, user_id: U, title: 'Weekly', start_time: '2026-12-15T23:00:00Z', end_time: '2026-12-16T00:00:00Z', capture_mode: 'inhouse_bot', status: 'done',
  recording_url: recUrl(U, M), attendees: [{ email: 'carla@acme.test' }, { email: 'guest@other.test' }, { email: 'ana@acme.test' }], stage_info: { build: 'v3c' }, ...patch });

test('cron queue: off without the Worker env; signed request per meeting with the real key, readers and company drive', async () => {
  assert.deepEqual(await queueDriveExports({ env: {}, database: async () => { throw new Error('no db'); } }), { enabled: false, queued: 0 });
  const db = appDb({ rows: [row(), row({ id: C, recording_url: recUrl(U, C).replace('.mp4', '-audio.m4a') })], copies: [{ user_id: U2 }] });
  const sent = [];
  const env = { ...R2, DRIVE_EXPORT_URL: 'https://drive-export.example.workers.dev/', EXPORT_HMAC_SECRET: SECRET };
  const fetchImpl = async (url, init) => { sent.push({ url, init }); return { ok: true, status: 200, json: async () => ({ state: 'queued' }) }; };
  const r = await queueDriveExports({ env, database: db.database, now: () => NOW, fetchImpl });
  assert.deepEqual(r, { enabled: true, queued: 1 });
  assert.equal(sent.length, 1, 'the audio-only meeting is skipped');
  assert.equal(sent[0].url, 'https://drive-export.example.workers.dev/export');
  assert.equal(verifyBody(SECRET, sent[0].init.body, sent[0].init.headers[SIGNATURE_HEADER], NOW), true);
  const payload = JSON.parse(sent[0].init.body);
  assert.deepEqual(payload, { meetingId: M, r2Key: `recordings/${U}/${M}.mp4`, fileName: '2026-12-15 Weekly.mp4', sharedDriveId: DRIVE_ID, ownerEmail: 'ana@acme.test', ownerName: 'Ana', shareWith: ['beto@acme.test', 'carla@acme.test'] });
  assert.doesNotThrow(() => validateParams(payload), 'what the app sends is what the Worker accepts');
  const p = db.patches.find((x) => x.path.includes(M));
  assert.deepEqual(p.body.stage_info, { build: 'v3c', driveExport: { requestedAt: new Date(NOW).toISOString(), attempts: 1, state: 'queued' } });
  assert.ok(db.queries.some((q) => q.includes('stage_info->videoTrimmed=is.null') && q.includes('stage_info->orgSource=is.null')));
});

test('cron queue: a finished copy is recorded with its link; an unreachable Worker is retried later', async () => {
  const env = { ...R2, DRIVE_EXPORT_URL: 'https://drive-export.example.workers.dev', EXPORT_HMAC_SECRET: SECRET };
  const done = appDb({ rows: [row()], copies: [{ id: C, user_id: U2, stage_info: { orgSource: { meetingId: M, userId: U } } }] });
  await queueDriveExports({ env, database: done.database, now: () => NOW, fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ state: 'complete', fileId: 'file-final-123456', link: 'https://drive.google.com/file/d/file-final-123456/view' }) }) });
  const linked = done.patches.filter((x) => x.body.stage_info?.driveExport?.fileId === 'file-final-123456');
  assert.equal(linked.length, 2, 'the meeting and the colleague copy');
  const down = appDb({ rows: [row()] });
  await queueDriveExports({ env, database: down.database, now: () => NOW, fetchImpl: async () => { throw new TypeError('fetch failed'); } });
  assert.equal(down.patches[0].body.stage_info.driveExport.state, 'unreachable');
  assert.equal(down.patches[0].body.stage_info.driveExport.attempts, 1);
});

test('callback: only a fresh, correctly signed body records the Drive link', async () => {
  const recorded = [];
  const handler = createCallbackHandler({ env: { EXPORT_HMAC_SECRET: SECRET }, now: () => NOW, record: async (x) => { recorded.push(x); return 1; } });
  const call = async (body, signature) => {
    const req = Readable.from([Buffer.from(body)]); req.method = 'POST'; req.headers = signature ? { [SIGNATURE_HEADER]: signature } : {};
    const res = { code: 0, body: null, headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await handler(req, res); return res;
  };
  const body = JSON.stringify({ meetingId: M, fileId: 'file-final-123456', link: 'https://drive.google.com/file/d/file-final-123456/view', shareFailed: [] });
  assert.equal((await call(body, signBody(SECRET, body, NOW))).code, 200);
  assert.equal(recorded.length, 1); assert.equal(recorded[0].fileId, 'file-final-123456');
  assert.equal((await call(body, signBody('wrong', body, NOW))).code, 401);
  assert.equal((await call(body, signBody(SECRET, body, NOW - 600000))).code, 401);
  assert.equal((await call(body, null)).code, 401);
  assert.equal((await call('x'.repeat(20000), signBody(SECRET, 'x', NOW))).code, 413);
  assert.equal(recorded.length, 1);
  await assert.rejects(recordDriveExport({ meetingId: 'nope', fileId: 'file-final-123456' }, { database: async () => [] }), /invalid_export/);
});

test('retention: a pending company export keeps the full video for the grace period, then it goes anyway', async () => {
  const env = { ...R2, VIDEO_FULL_HOURS: '24', DRIVE_EXPORT_URL: 'https://drive-export.example.workers.dev', EXPORT_HMAC_SECRET: SECRET };
  const audio = recUrl(U, M).replace('.mp4', '-audio.m4a');
  const rowAt = (endedHoursAgo, info = {}) => row({ end_time: new Date(NOW - endedHoursAgo * 3600000).toISOString(), stage_info: { audioArchive: audio, ...info } });
  const run = async (r, { members = async () => new Map([[U, {}]]) } = {}) => {
    const deleted = [];
    const database = async (path, opts = {}) => (opts.method === 'PATCH' || path.includes('orgSource') || path.includes('end_time=is.null') ? [] : [r]);
    const out = await expireOldVideos({ env, database, now: () => NOW, deleteKeys: async (k) => { deleted.push(...k); }, exportMembers: members });
    return { out, deleted };
  };
  assert.equal((await run(rowAt(30))).out.trimmed, 0, 'pending export, inside the grace');
  assert.equal((await run(rowAt(24 + DRIVE_GRACE_HOURS + 1))).out.trimmed, 1, 'past the grace the video goes');
  assert.equal((await run(rowAt(30, { driveExport: { fileId: 'file-final-123456' } }))).out.trimmed, 1, 'already in Drive');
  assert.equal((await run(rowAt(30), { members: async () => new Map() })).out.trimmed, 1, 'company without the export');
  assert.equal((await run(rowAt(30), { members: async () => { throw new Error('db down'); } })).out.trimmed, 0, 'unknown: keep it this run');
  assert.equal(exportHoldsVideo(rowAt(30), null, 24, NOW), false);
});

test('members: only companies with the export on and a valid drive', async () => {
  const database = async (path) => path.startsWith('organizations?')
    ? [{ id: ORG, domains: [], settings: { driveExport: { enabled: true, sharedDriveId: DRIVE_ID } } }, { id: C, settings: { driveExport: { enabled: true } } }]
    : [{ id: U, email: 'ana@acme.test', org_id: ORG }, { id: U2, email: 'bad', org_id: ORG }];
  const m = await driveExportMembers({ database });
  assert.deepEqual([...m.keys()], [U]);
});

test('the Drive link reaches the meeting owner only; share-link viewers get neither the link nor the export details', () => {
  const meeting = { ...row(), stage_info: { driveExport: { fileId: 'file-final-123456', link: 'https://drive.google.com/file/d/file-final-123456/view' }, build: 'v3c' } };
  const owner = serializeLegacyMedia(meeting, null, { env: R2 });
  assert.equal(owner.drive_link, 'https://drive.google.com/file/d/file-final-123456/view');
  const viewer = serializeLegacyMedia(meeting, 'share-fixture-token'.padEnd(40, 'x'), { env: R2 });
  assert.equal(viewer.drive_link, null); assert.equal(viewer.stage_info.driveExport, undefined); assert.equal(viewer.stage_info.build, 'v3c');
  const evil = serializeLegacyMedia({ ...meeting, stage_info: { driveExport: { link: 'javascript:alert(1)' } } }, null, { env: R2 });
  assert.equal(evil.drive_link, null);
});

test('Drive 403: rate limits retry the step, missing access fails for good', async () => {
  const reply = (status, body) => async () => ({ status, ok: false, headers: new Headers(), json: async () => body });
  const ctx = (fetch) => ({ fetch, token: async () => 'tok', fail: (message) => Object.assign(new Error(message), { nonRetryable: true }) });
  const limited = { error: { code: 403, errors: [{ reason: 'userRateLimitExceeded' }] } };
  const denied = { error: { code: 403, errors: [{ reason: 'insufficientFilePermissions' }] } };
  await assert.rejects(findOne(ctx(reply(403, limited)), DRIVE_ID, 'q'), (e) => e.message === 'drive_403' && !e.nonRetryable);
  await assert.rejects(findOne(ctx(reply(403, denied)), DRIVE_ID, 'q'), (e) => e.message === 'drive_403' && e.nonRetryable === true);
  await assert.rejects(findOne(ctx(reply(403, null)), DRIVE_ID, 'q'), (e) => e.nonRetryable === true, 'no reason: treated as no access');
  const p = { fileName: 'a.mp4', meetingId: M, contentType: 'video/mp4' };
  await assert.rejects(createSession(ctx(reply(403, { error: { errors: [{ reason: 'rateLimitExceeded' }] } })), p, 'folder-1', 10), (e) => e.message === 'session_403' && !e.nonRetryable);
  await assert.rejects(createSession(ctx(reply(403, denied)), p, 'folder-1', 10), (e) => e.nonRetryable === true);
});

