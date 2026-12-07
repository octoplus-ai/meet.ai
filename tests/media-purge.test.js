import test from 'node:test';
import assert from 'node:assert/strict';
import { mediaKeys, mediaOwner, queueMediaPurge, queueFolderPurge, drainMediaPurges, probeMediaStorage } from '../api/lib/media-purge.js';
import { createStorageCheckHandler } from '../api/admin/storage-check.js';

const env = { R2_ACCOUNT_ID: 'a'.repeat(32), R2_BUCKET: 'octomeet-recordings', R2_LEGACY_ACCESS_KEY_ID: 'fixture-key', R2_LEGACY_SECRET_ACCESS_KEY: 'fixture-secret' };
const U1 = '11111111-1111-4111-8111-111111111111', U2 = '22222222-2222-4222-8222-222222222222';
const M1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', M2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', M3 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const NOW = Date.parse('2026-12-07T12:00:00Z');

function storage(statusFor = () => 204, pages = []) {
  const calls = [];
  const fetcher = async (url, options) => {
    const u = new URL(url);
    calls.push({ method: options.method, path: decodeURIComponent(u.pathname), query: Object.fromEntries(u.searchParams), host: u.host });
    if (options.method === 'GET') {
      const page = pages.shift() || '<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>';
      return { status: 200, text: async () => page };
    }
    return { status: statusFor(decodeURIComponent(u.pathname)), body: null };
  };
  return { calls, fetcher };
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

test('a copy or adopted primary resolves to the recording bot folder, never to arbitrary paths', () => {
  assert.deepEqual(mediaOwner({ id: M1, user_id: U1 }), { owner: U1, meetingId: M1 });
  assert.deepEqual(mediaOwner({ id: M2, user_id: U2, stage_info: { orgSource: { userId: U1, meetingId: M1 } } }), { owner: U1, meetingId: M1 });
  assert.equal(mediaOwner({ id: '../x', user_id: U1 }), null);
  assert.deepEqual(mediaOwner({ id: M1, user_id: U1, stage_info: { orgSource: { userId: '../../', meetingId: M2 } } }), { owner: U1, meetingId: M1 });
  assert.deepEqual(mediaKeys(U1, M1), [`recordings/${U1}/${M1}.mp4`, `recordings/${U1}/${M1}.webm`, `recordings/${U1}/${M1}-cover.jpg`, `recordings/${U1}/${M1}-payload.json`]);
});

test('only bot recordings are queued, once per recording, before any row is deleted', async () => {
  const { calls, database } = db();
  const rows = [
    { id: M1, user_id: U1, capture_mode: 'inhouse_bot' },
    { id: M2, user_id: U1, capture_mode: 'inhouse_bot', stage_info: { orgSource: { userId: U1, meetingId: M1 } } },
    { id: M3, user_id: U1, capture_mode: 'zoom_rtms' }, { id: M3, user_id: U1, capture_mode: 'media_api' },
  ];
  const queued = await queueMediaPurge(rows, 'meeting_deleted', { database });
  assert.equal(queued.length, 1);
  assert.deepEqual(calls[0].body, [{ owner_user_id: U1, meeting_id: M1, reason: 'meeting_deleted' }]);
  assert.deepEqual(await queueMediaPurge([{ id: M3, user_id: U1, capture_mode: 'zoom_rtms' }], 'meeting_deleted', { database }), []);
  await assert.rejects(queueFolderPurge('', { database }), /invalid_owner/);
});

test('a deleted meeting loses all four files through signed DELETEs on its own folder only', async () => {
  const job = { id: 7, owner_user_id: U1, meeting_id: M1, attempts: 0, created_at: new Date(NOW).toISOString() };
  const { calls, database } = db({ jobs: [job] });
  const r2 = storage((path) => path.endsWith('.webm') ? 404 : 204);
  assert.deepEqual(await drainMediaPurges({ ids: [7], database, fetcher: r2.fetcher, env, now: () => NOW }), ['purged']);
  assert.deepEqual(r2.calls.map((c) => c.method), ['DELETE', 'DELETE', 'DELETE', 'DELETE']);
  assert.deepEqual(r2.calls.map((c) => c.path), mediaKeys(U1, M1).map((k) => '/octomeet-recordings/' + k));
  assert.ok(r2.calls.every((c) => c.host === env.R2_ACCOUNT_ID + '.r2.cloudflarestorage.com' && c.query['X-Amz-Signature'] && c.query['X-Amz-Credential'].startsWith('fixture-key/')));
  assert.ok(calls.some((c) => c.path === 'media_purges?id=eq.7' && c.method === 'DELETE'));
});

test('a recording that a colleague copy still plays is kept, and the job ends after the grace period', async () => {
  const fresh = { id: 8, owner_user_id: U1, meeting_id: M1, attempts: 0, created_at: new Date(NOW - 60000).toISOString() };
  let state = db({ jobs: [fresh], used: new Set(['copy:' + M1]) }), r2 = storage();
  assert.deepEqual(await drainMediaPurges({ database: state.database, fetcher: r2.fetcher, env, now: () => NOW }), ['kept']);
  assert.equal(r2.calls.length, 0);
  const patch = state.calls.find((c) => c.method === 'PATCH');
  assert.equal(patch.body.next_attempt_at, new Date(NOW - 60000 + 600000).toISOString());
  const old = { ...fresh, created_at: new Date(NOW - 3600000).toISOString() };
  state = db({ jobs: [old], used: new Set(['copy:' + M1]) });
  assert.deepEqual(await drainMediaPurges({ database: state.database, fetcher: r2.fetcher, env, now: () => NOW }), ['kept']);
  assert.ok(state.calls.some((c) => c.path === 'media_purges?id=eq.8' && c.method === 'DELETE'));
  assert.equal(r2.calls.length, 0);
});

test('a storage refusal keeps the job with backoff and a short error code', async () => {
  const job = { id: 9, owner_user_id: U1, meeting_id: M1, attempts: 2, created_at: new Date(NOW).toISOString() };
  const { calls, database } = db({ jobs: [job] }), r2 = storage(() => 403);
  assert.deepEqual(await drainMediaPurges({ database, fetcher: r2.fetcher, env, now: () => NOW }), ['retry']);
  const patch = calls.find((c) => c.method === 'PATCH');
  assert.equal(patch.body.attempts, 3); assert.equal(patch.body.last_error, 'r2_delete_403');
  assert.equal(patch.body.next_attempt_at, new Date(NOW + 60000 * 8).toISOString());
  assert.equal(calls.some((c) => c.method === 'DELETE'), false);
});

test('an account sweep lists only that folder across pages and spares files colleagues still use', async () => {
  const job = { id: 10, owner_user_id: U1, meeting_id: null, attempts: 0, created_at: new Date(NOW).toISOString() };
  const pages = [
    `<ListBucketResult><Contents><Key>recordings/${U1}/${M1}.mp4</Key></Contents><Contents><Key>recordings/${U1}/${M2}.mp4</Key></Contents><IsTruncated>true</IsTruncated><NextContinuationToken>tok&amp;1</NextContinuationToken></ListBucketResult>`,
    `<ListBucketResult><Contents><Key>recordings/${U1}/${M1}-cover.jpg</Key></Contents><Contents><Key>recordings/${U1}/odd-file.bin</Key></Contents><IsTruncated>false</IsTruncated></ListBucketResult>`,
  ];
  const { database } = db({ jobs: [job], used: new Set(['copy:' + M2]) }), r2 = storage(() => 204, pages);
  assert.deepEqual(await drainMediaPurges({ database, fetcher: r2.fetcher, env, now: () => NOW }), ['purged']);
  const lists = r2.calls.filter((c) => c.method === 'GET');
  assert.equal(lists.length, 2);
  assert.ok(lists.every((c) => c.path === '/octomeet-recordings' && c.query.prefix === `recordings/${U1}/` && c.query['list-type'] === '2'));
  assert.equal(lists[1].query['continuation-token'], 'tok&1');
  assert.deepEqual(r2.calls.filter((c) => c.method === 'DELETE').map((c) => c.path.replace('/octomeet-recordings/', '')),
    [`recordings/${U1}/${M1}.mp4`, `recordings/${U1}/${M1}-cover.jpg`, `recordings/${U1}/odd-file.bin`]);
});

test('malformed jobs never reach storage, and an empty id list does nothing', async () => {
  const bad = { id: 11, owner_user_id: '', meeting_id: null, attempts: 0, created_at: new Date(NOW).toISOString() };
  const { calls, database } = db({ jobs: [bad] }), r2 = storage();
  assert.deepEqual(await drainMediaPurges({ database, fetcher: r2.fetcher, env, now: () => NOW }), ['retry']);
  assert.equal(r2.calls.length, 0);
  assert.equal(calls.find((c) => c.method === 'PATCH').body.last_error, 'invalid_job');
  const empty = db();
  assert.deepEqual(await drainMediaPurges({ ids: [], database: empty.database, fetcher: r2.fetcher, env }), []);
  assert.equal(empty.calls.length, 0);
});

test('the storage check touches only random probe keys and is internal only', async () => {
  const r2 = storage(() => 204);
  assert.deepEqual(await probeMediaStorage({ env, fetcher: r2.fetcher }), { delete: 204, list: 200, ok: true });
  assert.ok(r2.calls.every((c) => (c.method === 'DELETE' ? c.path : c.query.prefix).includes('purge-probe/')));
  const denied = storage(() => 403);
  assert.equal((await probeMediaStorage({ env, fetcher: denied.fetcher })).ok, false);
  const res = () => ({ code: 0, body: null, headers: {}, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
  const handler = (user) => createStorageCheckHandler({ getUser: async () => user, probe: async () => ({ ok: true, delete: 204, list: 200 }), database: async () => [{ attempts: 0 }, { attempts: 3 }] });
  let r = res(); await handler(null)({ method: 'GET' }, r); assert.equal(r.code, 401);
  r = res(); await handler({ id: U2, email: 'tester@example.com', plan: 'free' })({ method: 'GET' }, r); assert.equal(r.code, 403);
  const saved = process.env.APP_INTERNAL_EMAILS; process.env.APP_INTERNAL_EMAILS = 'staff@octo.example';
  try { r = res(); await handler({ id: U1, email: 'staff@octo.example' })({ method: 'GET' }, r); }
  finally { if (saved === undefined) delete process.env.APP_INTERNAL_EMAILS; else process.env.APP_INTERNAL_EMAILS = saved; }
  assert.equal(r.code, 200); assert.deepEqual(r.body, { ok: true, delete: 204, list: 200, pending: 2, failing: 1 });
});

test('deleting a bot meeting queues its files before the rows go, then purges them in the same request', async () => {
  const { default: meetingDelete } = await import('../api/meeting-delete.js');
  const order = [], savedFetch = globalThis.fetch, savedEnv = { ...process.env };
  Object.assign(process.env, env);
  globalThis.fetch = async (url, options = {}) => {
    const address = String(url), method = options.method || 'GET';
    if (address.includes('.r2.cloudflarestorage.com/')) { order.push('r2 ' + method); return new Response(null, { status: 204 }); }
    const path = address.split('/rest/v1/')[1];
    if (!path) throw new Error('External requests forbidden');
    order.push(method + ' ' + path.split('?')[0]);
    if (path.startsWith('sessions?')) return Response.json([{ user_id: U1 }]);
    if (method === 'GET' && path.startsWith('meetings?id=eq.') && path.includes('select=id,user_id,status')) return Response.json([{ id: M1, user_id: U1, status: 'done', capture_mode: 'inhouse_bot', stage_info: {} }]);
    if (method === 'POST' && path === 'media_purges') return Response.json(JSON.parse(options.body).map((row) => ({ id: 5, ...row })));
    if (method === 'GET' && path.startsWith('media_purges?id=in.(5)')) return Response.json([{ id: 5, owner_user_id: U1, meeting_id: M1, attempts: 0, created_at: new Date().toISOString() }]);
    if (method === 'DELETE') return Response.json(null);
    if (method === 'GET' && path.startsWith('meetings?')) return Response.json([]);
    throw new Error('Unexpected fixture request: ' + path);
  };
  try {
    const res = { statusCode: 0, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
    await meetingDelete({ method: 'POST', body: { meetingId: M1 }, headers: { cookie: 'om_session=fixture' } }, res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(order, ['GET sessions', 'GET meetings', 'POST media_purges', 'DELETE reports', 'DELETE meetings',
      'GET media_purges', 'GET meetings', 'GET meetings', 'r2 DELETE', 'r2 DELETE', 'r2 DELETE', 'r2 DELETE', 'DELETE media_purges']);
  } finally { globalThis.fetch = savedFetch; process.env = savedEnv; }
});
