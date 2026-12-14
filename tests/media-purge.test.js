import test from 'node:test';
import assert from 'node:assert/strict';
import { mediaKeys, meetingPrefixes, ownerPrefixes, mediaOwner, supabaseCoverPath, queueMediaPurge, queueFolderPurge, drainMediaPurges, probeMediaStorage, MAX_RETRY_MS } from '../api/lib/media-purge.js';
import { createStorageCheckHandler } from '../api/admin/storage-check.js';

const SUPA = 'https://fixture.supabase.co';
const env = { R2_ACCOUNT_ID: 'a'.repeat(32), R2_BUCKET: 'octomeet-recordings', R2_LEGACY_ACCESS_KEY_ID: 'fixture-key', R2_LEGACY_SECRET_ACCESS_KEY: 'fixture-secret', SUPABASE_URL: SUPA, SUPABASE_SERVICE_ROLE_KEY: 'service-fixture' };
const U1 = '11111111-1111-4111-8111-111111111111', U2 = '22222222-2222-4222-8222-222222222222';
const M1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', M2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', M3 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', M4 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const NOW = Date.parse('2026-12-07T12:00:00Z');
const HOUR = 3600000, DAY = 24 * HOUR;
const cover = (name) => `${SUPA}/storage/v1/object/public/covers/${name}`;
const silent = () => {};

// R2 bucket holding `files` (ListObjectsV2 by prefix, `pageSize` keys per page) + Supabase Storage.
function storage({ files = [], status = () => 204, pageSize = 1000, supabaseStatus = 200 } = {}) {
  const calls = [];
  const fetcher = async (url, options = {}) => {
    const u = new URL(url);
    const call = { method: options.method, path: decodeURIComponent(u.pathname), query: Object.fromEntries(u.searchParams), host: u.host, headers: options.headers || {}, body: options.body ? JSON.parse(options.body) : undefined };
    calls.push(call);
    if (u.host === 'fixture.supabase.co') return { status: supabaseStatus, body: null };
    if (options.method === 'GET') {
      const all = files.filter((key) => key.startsWith(call.query.prefix));
      const start = Number((call.query['continuation-token'] || 'tok&0').split('&')[1]);
      const page = all.slice(start, start + pageSize), more = start + pageSize < all.length;
      return { status: 200, text: async () => `<ListBucketResult>${page.map((k) => `<Contents><Key>${k}</Key></Contents>`).join('')}<IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>tok&amp;${start + pageSize}</NextContinuationToken>` : ''}</ListBucketResult>` };
    }
    return { status: status(call.path), body: null };
  };
  const r2 = () => calls.filter((c) => c.host !== 'fixture.supabase.co');
  return {
    calls, fetcher,
    lists: () => r2().filter((c) => c.method === 'GET'),
    deleted: () => r2().filter((c) => c.method === 'DELETE').map((c) => c.path.replace('/octomeet-recordings/', '')),
    supabase: () => calls.filter((c) => c.host === 'fixture.supabase.co'),
  };
}

function db({ jobs = [], used = new Set() } = {}) {
  const calls = [];
  const database = async (path, options = {}) => {
    calls.push({ path, method: options.method || 'GET', body: options.body });
    if (path.startsWith('media_purges?') && (options.method || 'GET') === 'GET') return jobs;
    if (path.startsWith('media_purges') && options.method === 'POST') return options.body.map((row, i) => ({ id: 100 + i, ...row }));
    const own = /^meetings\?id=eq\.([0-9a-f-]{36})&/.exec(path), copy = /orgSource->>meetingId=eq\.([0-9a-f-]{36})&/.exec(path);
    if (own) return used.has('row:' + own[1]) ? [{ id: own[1] }] : [];
    if (copy) return used.has('copy:' + copy[1]) ? [{ id: 'copy' }] : [];
    return [];
  };
  return { calls, database };
}

const job = (fields) => ({ id: 7, owner_user_id: U1, meeting_id: M1, reason: 'meeting_deleted', storage_paths: [], attempts: 0, created_at: new Date(NOW).toISOString(), ...fields });

test('a copy or adopted primary resolves to the recording bot folder, never to arbitrary paths', () => {
  assert.deepEqual(mediaOwner({ id: M1, user_id: U1 }), { owner: U1, meetingId: M1 });
  assert.deepEqual(mediaOwner({ id: M2, user_id: U2, stage_info: { orgSource: { userId: U1, meetingId: M1 } } }), { owner: U1, meetingId: M1 });
  assert.equal(mediaOwner({ id: '../x', user_id: U1 }), null);
  assert.deepEqual(mediaOwner({ id: M1, user_id: U1, stage_info: { orgSource: { userId: '../../', meetingId: M2 } } }), { owner: U1, meetingId: M1 });
  assert.deepEqual(mediaKeys(U1, M1), [`recordings/${U1}/${M1}.mp4`, `recordings/${U1}/${M1}.webm`, `recordings/${U1}/${M1}-audio.m4a`, `recordings/${U1}/${M1}-cover.jpg`, `recordings/${U1}/${M1}-payload.json`]);
  assert.deepEqual(meetingPrefixes(U1, M1), [`recordings/${U1}/${M1}`, `private/${U1}/${M1}/`, `recovery/${U1}/${M1}/`, `rec-parts/${U1}/${M1}/`]);
  assert.deepEqual(ownerPrefixes(U1), [`recordings/${U1}/`, `private/${U1}/`, `recovery/${U1}/`, `rec-parts/${U1}/`]);
});

test('legacy covers are recognised only in our own Supabase Storage, never as an arbitrary path', () => {
  assert.equal(supabaseCoverPath(cover('bot-42.jpg'), env), 'covers/bot-42.jpg');
  assert.equal(supabaseCoverPath(cover('bot%2F..%2Fsecret.jpg'), env), null);
  assert.equal(supabaseCoverPath(cover('..jpg'), env), null);
  assert.equal(supabaseCoverPath('https://evil.example/storage/v1/object/public/covers/bot-42.jpg', env), null);
  assert.equal(supabaseCoverPath(`https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/octomeet-recordings/recordings/${U1}/${M1}-cover.jpg`, env), null);
  assert.equal(supabaseCoverPath(null, env), null);
});

test('every capture mode except Zoom RTMS is queued once per recording, with its legacy cover', async () => {
  const { calls, database } = db();
  const rows = [
    { id: M1, user_id: U1, capture_mode: 'inhouse_bot', cover_url: `https://r2.example/recordings/${U1}/${M1}-cover.jpg` },
    { id: M2, user_id: U1, capture_mode: 'inhouse_bot', stage_info: { orgSource: { userId: U1, meetingId: M1 } }, cover_url: cover('not-mine.jpg') },
    { id: M3, user_id: U1, capture_mode: 'recall', cover_url: cover('bot-3.jpg') },
    { id: M4, user_id: U1, capture_mode: 'zoom_rtms' },
  ];
  const queued = await queueMediaPurge(rows, 'meeting_deleted', { database, env });
  assert.equal(queued.length, 2);
  assert.deepEqual(calls[0].body, [
    { owner_user_id: U1, meeting_id: M1, reason: 'meeting_deleted', storage_paths: [] },
    { owner_user_id: U1, meeting_id: M3, reason: 'meeting_deleted', storage_paths: ['covers/bot-3.jpg'] },
  ]);
  assert.deepEqual(await queueMediaPurge([{ id: M4, user_id: U1, capture_mode: 'zoom_rtms' }], 'meeting_deleted', { database, env }), []);
  assert.deepEqual((await queueFolderPurge(U1, { database }))[0], { id: 100, owner_user_id: U1, meeting_id: null, reason: 'account_deleted', storage_paths: [] });
  await assert.rejects(queueFolderPurge('', { database }), /invalid_owner/);
});

test('a deleted meeting loses every file of its own under the three layouts, its legacy cover, and nothing else', async () => {
  const mine = [
    `recordings/${U1}/${M1}.mp4`, `recordings/${U1}/${M1}-cover.jpg`, `recordings/${U1}/${M1}-pip.mp4`, `recordings/${U1}/${M1}/chunks/0001.webm`,
    `private/${U1}/${M1}/recording.mp4`, `private/${U1}/${M1}/audio.wav`, `recovery/${U1}/${M1}/2026-10-29T22-46/payload.json`,
  ];
  const others = [`recordings/${U1}/${M2}.mp4`, `private/${U1}/${M2}/recording.mp4`, `recovery/${U1}/${M2}/x/manifest.json`, `recordings/${U2}/${M1}.mp4`];
  const { calls, database } = db({ jobs: [job({ storage_paths: ['covers/bot-1.jpg'] })] });
  const r2 = storage({ files: [...mine, ...others], status: (path) => path.endsWith('.webm') ? 404 : 204 });
  assert.deepEqual(await drainMediaPurges({ ids: [7], database, fetcher: r2.fetcher, env, now: () => NOW, log: silent }), ['purged']);
  assert.deepEqual(r2.lists().map((c) => c.query.prefix), meetingPrefixes(U1, M1));
  assert.deepEqual(new Set(r2.deleted()), new Set([...mediaKeys(U1, M1), ...mine]));
  assert.ok(others.every((key) => !r2.deleted().includes(key)));
  assert.ok(r2.calls.filter((c) => c.host !== 'fixture.supabase.co').every((c) => c.host === env.R2_ACCOUNT_ID + '.r2.cloudflarestorage.com' && c.query['X-Amz-Signature'] && c.query['X-Amz-Credential'].startsWith('fixture-key/')));
  const [supa] = r2.supabase();
  assert.equal(supa.method, 'DELETE'); assert.equal(supa.path, '/storage/v1/object/covers');
  assert.deepEqual(supa.body, { prefixes: ['bot-1.jpg'] }); assert.equal(supa.headers.Authorization, 'Bearer service-fixture');
  assert.ok(calls.some((c) => c.path === 'media_purges?id=eq.7' && c.method === 'DELETE'));
});

test('a recording that a colleague copy still plays is kept, and the job ends after the grace period', async () => {
  const fresh = job({ id: 8, created_at: new Date(NOW - 60000).toISOString() });
  let state = db({ jobs: [fresh], used: new Set(['copy:' + M1]) }), r2 = storage();
  assert.deepEqual(await drainMediaPurges({ database: state.database, fetcher: r2.fetcher, env, now: () => NOW, log: silent }), ['kept']);
  assert.equal(r2.calls.length, 0);
  const patch = state.calls.find((c) => c.method === 'PATCH');
  assert.equal(patch.body.next_attempt_at, new Date(NOW - 60000 + 600000).toISOString());
  const old = { ...fresh, created_at: new Date(NOW - HOUR).toISOString() };
  state = db({ jobs: [old], used: new Set(['copy:' + M1]) });
  assert.deepEqual(await drainMediaPurges({ database: state.database, fetcher: r2.fetcher, env, now: () => NOW, log: silent }), ['kept']);
  assert.ok(state.calls.some((c) => c.path === 'media_purges?id=eq.8' && c.method === 'DELETE'));
  assert.equal(r2.calls.length, 0);
});

test('a storage refusal is recorded on the job and in the log, and retried with backoff', async () => {
  const { calls, database } = db({ jobs: [job({ id: 9, attempts: 2 })] }), r2 = storage({ files: [`recordings/${U1}/${M1}.mp4`], status: () => 403 });
  const logs = [];
  assert.deepEqual(await drainMediaPurges({ database, fetcher: r2.fetcher, env, now: () => NOW, log: (m) => logs.push(m) }), ['retry']);
  const patch = calls.find((c) => c.method === 'PATCH');
  assert.equal(patch.body.attempts, 3); assert.equal(patch.body.last_error, 'r2_delete_403');
  assert.equal(patch.body.next_attempt_at, new Date(NOW + 60000 * 8).toISOString());
  assert.equal(calls.some((c) => c.method === 'DELETE'), false);
  assert.match(logs[0], /job 9 \(meeting_deleted\) attempt 3 failed: r2_delete_403$/);
});

test('while storage keeps failing, retries come at most 6 hours apart and the files go as soon as it recovers, well within 30 days', async () => {
  const outageEnds = NOW + 10 * DAY;
  let current = job({ id: 12, created_at: new Date(NOW).toISOString() }), done = false, at = NOW, attempts = 0;
  const logs = [];
  const database = async (path, options = {}) => {
    if (path.startsWith('media_purges?') && (options.method || 'GET') === 'GET') return done ? [] : [current];
    if (path === 'media_purges?id=eq.12' && options.method === 'PATCH') { current = { ...current, ...options.body }; return null; }
    if (path === 'media_purges?id=eq.12' && options.method === 'DELETE') { done = true; return null; }
    return [];
  };
  while (!done) {
    assert.ok(at - NOW < 30 * DAY, 'still pending after 30 days');
    const r2 = storage({ files: [`recordings/${U1}/${M1}.mp4`], status: () => (at < outageEnds ? 503 : 204) });
    await drainMediaPurges({ database, fetcher: r2.fetcher, env, now: () => at, log: (m) => logs.push(m) });
    if (done) break;
    attempts++;
    const next = Date.parse(current.next_attempt_at);
    assert.ok(next > at && next - at <= MAX_RETRY_MS, `retry ${attempts} waits ${(next - at) / HOUR} h`);
    at = next;
  }
  assert.ok(at >= outageEnds && at <= outageEnds + MAX_RETRY_MS, 'purged at the first retry after the outage');
  assert.equal(current.attempts, attempts); assert.equal(current.last_error, 'r2_delete_503');
  assert.ok(logs.some((m) => m.includes('OVERDUE')), 'flagged once pending for more than 7 days');
  assert.ok(!logs.slice(0, 5).some((m) => m.includes('OVERDUE')));
});

test('a legacy cover that cannot be removed keeps the job, so it is retried too', async () => {
  let state = db({ jobs: [job({ id: 13, storage_paths: ['covers/bot-1.jpg'] })] });
  assert.deepEqual(await drainMediaPurges({ database: state.database, fetcher: storage({ supabaseStatus: 500 }).fetcher, env, now: () => NOW, log: silent }), ['retry']);
  assert.equal(state.calls.find((c) => c.method === 'PATCH').body.last_error, 'storage_delete_500');
  state = db({ jobs: [job({ id: 13, storage_paths: ['covers/bot-1.jpg'] })] });
  const { SUPABASE_SERVICE_ROLE_KEY, ...noKey } = env;
  assert.deepEqual(await drainMediaPurges({ database: state.database, fetcher: storage().fetcher, env: noKey, now: () => NOW, log: silent }), ['retry']);
  assert.equal(state.calls.find((c) => c.method === 'PATCH').body.last_error, 'storage_not_configured');
});

test('an account sweep covers the three folders across pages and spares files colleagues still use', async () => {
  const files = [
    `recordings/${U1}/${M1}.mp4`, `recordings/${U1}/${M1}-cover.jpg`, `recordings/${U1}/${M2}.mp4`, `recordings/${U1}/odd-file.bin`,
    `private/${U1}/${M3}/recording.mp4`, `recovery/${U1}/${M1}/r1/manifest.json`, `recordings/${U2}/${M4}.mp4`, `private/${U2}/${M4}/recording.mp4`,
  ];
  const { calls, database } = db({ jobs: [job({ id: 10, meeting_id: null, reason: 'account_deleted' })], used: new Set(['copy:' + M2]) });
  const r2 = storage({ files, pageSize: 2 });
  assert.deepEqual(await drainMediaPurges({ database, fetcher: r2.fetcher, env, now: () => NOW, log: silent }), ['purged']);
  assert.deepEqual(r2.lists().map((c) => c.query.prefix), [`recordings/${U1}/`, `recordings/${U1}/`, `private/${U1}/`, `recovery/${U1}/`, `rec-parts/${U1}/`]);
  assert.ok(r2.lists().every((c) => c.path === '/octomeet-recordings' && c.query['list-type'] === '2'));
  assert.equal(r2.lists()[1].query['continuation-token'], 'tok&2');
  assert.deepEqual(r2.deleted(), [`recordings/${U1}/${M1}.mp4`, `recordings/${U1}/${M1}-cover.jpg`, `recordings/${U1}/odd-file.bin`, `private/${U1}/${M3}/recording.mp4`, `recovery/${U1}/${M1}/r1/manifest.json`]);
  assert.equal(calls.filter((c) => c.path.startsWith(`meetings?id=eq.${M1}&`)).length, 1, 'each meeting is checked once');
});

test('malformed jobs never reach any storage, and an empty id list does nothing', async () => {
  for (const bad of [job({ id: 11, owner_user_id: '', meeting_id: null }), job({ id: 11, storage_paths: ['covers/../secrets.json'] }), job({ id: 11, storage_paths: ['avatars/x.jpg'] })]) {
    const { calls, database } = db({ jobs: [bad] }), r2 = storage({ files: [`recordings/${U1}/${M1}.mp4`] });
    assert.deepEqual(await drainMediaPurges({ database, fetcher: r2.fetcher, env, now: () => NOW, log: silent }), ['retry']);
    assert.equal(r2.calls.length, 0);
    assert.match(calls.find((c) => c.method === 'PATCH').body.last_error, /^invalid_(job|storage_path)$/);
  }
  const empty = db();
  assert.deepEqual(await drainMediaPurges({ ids: [], database: empty.database, fetcher: storage().fetcher, env }), []);
  assert.equal(empty.calls.length, 0);
});

test('the storage check touches only random probe keys, is internal only and reports stuck purges', async () => {
  const r2 = storage();
  assert.deepEqual(await probeMediaStorage({ env, fetcher: r2.fetcher }), { delete: 204, list: 200, ok: true });
  assert.ok(r2.calls.every((c) => (c.method === 'DELETE' ? c.path : c.query.prefix).includes('purge-probe/')));
  const denied = storage({ status: () => 403 });
  assert.equal((await probeMediaStorage({ env, fetcher: denied.fetcher })).ok, false);
  const res = () => ({ code: 0, body: null, headers: {}, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
  const queue = [{ attempts: 9, created_at: new Date(NOW - 8 * DAY).toISOString() }, { attempts: 0, created_at: new Date(NOW - HOUR).toISOString() }];
  const handler = (user) => createStorageCheckHandler({ getUser: async () => user, probe: async () => ({ ok: true, delete: 204, list: 200 }), database: async () => queue, now: () => NOW });
  let r = res(); await handler(null)({ method: 'GET' }, r); assert.equal(r.code, 401);
  r = res(); await handler({ id: U2, email: 'tester@example.com', plan: 'free' })({ method: 'GET' }, r); assert.equal(r.code, 403);
  const saved = process.env.APP_INTERNAL_EMAILS; process.env.APP_INTERNAL_EMAILS = 'staff@octo.example';
  try { r = res(); await handler({ id: U1, email: 'staff@octo.example' })({ method: 'GET' }, r); }
  finally { if (saved === undefined) delete process.env.APP_INTERNAL_EMAILS; else process.env.APP_INTERNAL_EMAILS = saved; }
  assert.equal(r.code, 200);
  assert.deepEqual(r.body, { ok: true, delete: 204, list: 200, pending: 2, failing: 1, overdue: 1, oldest: queue[0].created_at });
});

// Real handlers against a fake Supabase REST + R2 + Supabase Storage (global fetch).
async function withFakeBackend(rest, run) {
  const order = [], posts = [], savedFetch = globalThis.fetch, savedEnv = { ...process.env };
  Object.assign(process.env, env);
  globalThis.fetch = async (url, options = {}) => {
    const address = String(url), method = options.method || 'GET';
    if (address.includes('.r2.cloudflarestorage.com/')) {
      const u = new URL(address);
      order.push(`r2 ${method}${method === 'GET' ? ' ' + u.searchParams.get('prefix') : ''}`);
      return method === 'GET' ? new Response('<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>', { status: 200 }) : new Response(null, { status: 204 });
    }
    if (address.startsWith(SUPA + '/storage/v1/')) { order.push('storage ' + method + ' ' + options.body); return Response.json([]); }
    const path = address.split('/rest/v1/')[1];
    if (!path || !address.startsWith(SUPA)) throw new Error('External requests forbidden: ' + address);
    order.push(method + ' ' + path.split('?')[0]);
    if (method === 'POST' && path === 'media_purges') { const rows = JSON.parse(options.body); posts.push(rows); return Response.json(rows.map((row, i) => ({ id: posts.length * 10 + i, ...row }))); }
    if (method === 'GET' && path.startsWith('media_purges?id=in.')) {
      const ids = new Set(/id=in\.\(([^)]*)\)/.exec(path)[1].split(',').map(Number));
      return Response.json(posts.flatMap((rows, p) => rows.map((row, i) => ({ id: (p + 1) * 10 + i, attempts: 0, created_at: new Date().toISOString(), ...row }))).filter((j) => ids.has(j.id)));
    }
    const answer = rest(method, path);
    if (answer !== undefined) return Response.json(answer);
    if (method === 'DELETE') return Response.json(null);
    if (method === 'GET' && path.startsWith('meetings?')) return Response.json([]);
    throw new Error('Unexpected fixture request: ' + method + ' ' + path);
  };
  try { return await run({ order, posts }); } finally { globalThis.fetch = savedFetch; process.env = savedEnv; }
}
const response = () => ({ statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });

test('deleting a meeting queues its files before the rows go, then purges them in the same request', async () => {
  const { default: meetingDelete } = await import('../api/meeting-delete.js');
  await withFakeBackend((method, path) => {
    if (path.startsWith('sessions?')) return [{ user_id: U1 }];
    if (method === 'GET' && path.startsWith('meetings?id=eq.') && path.includes('select=id,user_id,status')) return [{ id: M1, user_id: U1, status: 'done', capture_mode: 'inhouse_bot', stage_info: {}, cover_url: null }];
  }, async ({ order, posts }) => {
    const res = response();
    await meetingDelete({ method: 'POST', body: { meetingId: M1 }, headers: { cookie: 'om_session=fixture' } }, res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(posts, [[{ owner_user_id: U1, meeting_id: M1, reason: 'meeting_deleted', storage_paths: [] }]]);
    assert.deepEqual(order, ['GET sessions', 'GET meetings', 'POST media_purges', 'DELETE reports', 'DELETE meetings',
      'GET media_purges', 'GET meetings', 'GET meetings', ...meetingPrefixes(U1, M1).map((p) => 'r2 GET ' + p),
      'r2 DELETE', 'r2 DELETE', 'r2 DELETE', 'r2 DELETE', 'r2 DELETE', 'DELETE media_purges']); // mp4, webm, audio copy, cover, payload
  });
});

test('deleting an account queues its folders, colleague copies and legacy covers before any row goes, then purges', async () => {
  const { default: accountDelete } = await import('../api/account/delete.js');
  await withFakeBackend((method, path) => {
    if (path.startsWith('sessions?') && method === 'GET') return [{ user_id: U1 }];
    if (path.startsWith('app_users?id=eq.') && method === 'GET') return [{ id: U1, email: 'ana@example.com', plan: 'free' }];
    if (method === 'GET' && path.startsWith('meetings?') && path.includes('cover_url')) return [
      { id: M1, user_id: U1, capture_mode: 'inhouse_bot', stage_info: {}, cover_url: null },
      { id: M2, user_id: U1, capture_mode: 'inhouse_bot', stage_info: { orgSource: { userId: U2, meetingId: M3 } }, cover_url: null },
      { id: M4, user_id: U1, capture_mode: 'recall', stage_info: null, cover_url: cover('bot-4.jpg') },
    ];
    if (method === 'GET' && (path.startsWith('meetings?') || path.startsWith('zoom_rtms_account_deletions?') || path.startsWith('oauth_tokens?'))) return [];
  }, async ({ order, posts }) => {
    const res = response();
    await accountDelete({ method: 'POST', body: { confirmEmail: 'Ana@Example.com' }, headers: { cookie: 'om_session=fixture' } }, res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(posts, [
      [{ owner_user_id: U2, meeting_id: M3, reason: 'account_deleted', storage_paths: [] }, { owner_user_id: U1, meeting_id: M4, reason: 'account_deleted', storage_paths: ['covers/bot-4.jpg'] }],
      [{ owner_user_id: U1, meeting_id: null, reason: 'account_deleted', storage_paths: [] }],
    ]);
    const firstRowDelete = order.findIndex((step) => /^DELETE (reports|meetings|artifacts|app_users)$/.test(step));
    assert.ok(order.lastIndexOf('POST media_purges') < firstRowDelete, 'files are queued before any row is deleted');
    assert.ok(order.indexOf('DELETE app_users') < order.indexOf('GET media_purges'), 'purged after the rows are gone');
    for (const prefix of [...meetingPrefixes(U2, M3), ...meetingPrefixes(U1, M4), ...ownerPrefixes(U1)]) assert.ok(order.includes('r2 GET ' + prefix), prefix);
    assert.ok(order.includes('storage DELETE {"prefixes":["bot-4.jpg"]}'));
    assert.equal(order.filter((step) => step === 'DELETE media_purges').length, 3);
    assert.match(res.headers['Set-Cookie'], /om_session=;.*Max-Age=0/);
  });
});
