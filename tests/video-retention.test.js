// cost-v2: video retention. Off by default; when on, only the video of old finished meetings goes (transcript,
// report and cover stay), shared company videos expire together with every colleague copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { retentionDays, expireOldVideos, videoKeys } from '../api/lib/video-retention.js';
import { deleteR2Keys } from '../api/lib/media-purge.js';

const U = '11111111-1111-4111-8111-111111111111', M = '22222222-2222-4222-8222-222222222222', C = '33333333-3333-4333-8333-333333333333', U2 = '44444444-4444-4444-8444-444444444444';
const NOW = Date.parse('2026-12-13T12:00:00Z');

test('retention is off unless VIDEO_RETENTION_DAYS is at least 7', async () => {
  assert.equal(retentionDays({}), 0);
  assert.equal(retentionDays({ VIDEO_RETENTION_DAYS: '3' }), 0);
  assert.equal(retentionDays({ VIDEO_RETENTION_DAYS: '60' }), 60);
  let queried = false;
  const r = await expireOldVideos({ env: {}, database: async () => { queried = true; return []; } });
  assert.deepEqual(r, { enabled: false, expired: 0 });
  assert.equal(queried, false);
});

test('old videos are deleted and marked; copies follow their primary; already expired rows are skipped', async () => {
  const rows = { [M]: { id: M, user_id: U, stage_info: { a: 1 }, recording_url: 'x' }, [C]: { id: C, user_id: U2, stage_info: { orgSource: { meetingId: M, userId: U } }, recording_url: 'x' } };
  const queries = [], deleted = [];
  const database = async (path, opts = {}) => {
    queries.push(path);
    if (opts.method === 'PATCH') { const id = decodeURIComponent(path.match(/id=eq\.([^&]+)/)[1]); Object.assign(rows[id], opts.body); return []; }
    if (path.includes('orgSource')) return [rows[C]];
    return [rows[M], rows[C], { id: 'bad', user_id: U, stage_info: {} }, { id: M, user_id: U, stage_info: { videoExpired: { at: 'x' } } }];
  };
  const r = await expireOldVideos({ env: { VIDEO_RETENTION_DAYS: '60' }, database, now: () => NOW, deleteKeys: async (keys) => { deleted.push(...keys); } });
  assert.deepEqual(r, { enabled: true, days: 60, expired: 1 });
  assert.match(queries[0], /start_time=lt\.2026-10-14T12%3A00%3A00\.000Z/);
  assert.match(queries[0], /recording_url=not\.is\.null/);
  assert.deepEqual(deleted, videoKeys(U, M));
  assert.equal(rows[M].recording_url, null);
  assert.deepEqual(rows[M].stage_info, { a: 1, videoExpired: { at: new Date(NOW).toISOString(), days: 60 } });
  assert.equal(rows[C].recording_url, null);
  assert.equal(rows[C].stage_info.videoExpired.days, 60);
  assert.deepEqual(rows[C].stage_info.orgSource, { meetingId: M, userId: U });
});

test('a failed delete leaves the meeting untouched for the next run', async () => {
  const row = { id: M, user_id: U, stage_info: {}, recording_url: 'x' };
  const database = async (path, opts = {}) => { if (opts.method === 'PATCH') throw new Error('must not patch'); return [row]; };
  const r = await expireOldVideos({ env: { VIDEO_RETENTION_DAYS: '30' }, database, now: () => NOW, deleteKeys: async () => { throw new Error('r2 down'); } });
  assert.equal(r.expired, 0);
  assert.equal(row.recording_url, 'x');
});

test('exact-key delete only accepts single meeting videos', async () => {
  await assert.rejects(deleteR2Keys(['recordings/x/y.mp4'], { fetcher: async () => ({ status: 204 }) }), /invalid_key/);
  await assert.rejects(deleteR2Keys([`recordings/${U}/${M}-cover.jpg`], { fetcher: async () => ({ status: 204 }) }), /invalid_key/);
  await assert.rejects(deleteR2Keys([`recordings/${U}/`], { fetcher: async () => ({ status: 204 }) }), /invalid_key/);
});
