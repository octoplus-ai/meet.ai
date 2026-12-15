// cost-v2: video retention. Off by default; when on, only the video of old finished meetings goes (transcript,
// report and cover stay), shared company videos expire together with every colleague copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { retentionDays, fullVideoHours, expireOldVideos, videoKeys, audioKey } from '../api/lib/video-retention.js';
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
  assert.deepEqual(r, { enabled: true, days: 60, fullHours: 0, expired: 1, trimmed: 0 });
  assert.match(queries[0], /start_time=lt\.2026-10-14T12%3A00%3A00\.000Z/);
  assert.match(queries[0], /recording_url=not\.is\.null/);
  assert.deepEqual(deleted, [...videoKeys(U, M), audioKey(U, M)]); // the audio copy goes too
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

// v3: with an audio copy the full video goes first (VIDEO_FULL_HOURS, or VIDEO_FULL_DAYS) and the meeting keeps playing the audio.
test('full-video period: hours win over days, only when shorter than VIDEO_RETENTION_DAYS', () => {
  assert.equal(fullVideoHours({}), 0);
  assert.equal(fullVideoHours({ VIDEO_FULL_HOURS: '24' }), 24);
  assert.equal(fullVideoHours({ VIDEO_FULL_HOURS: '24', VIDEO_FULL_DAYS: '30', VIDEO_RETENTION_DAYS: '365' }), 24);
  assert.equal(fullVideoHours({ VIDEO_FULL_DAYS: '30', VIDEO_RETENTION_DAYS: '365' }), 720);
  assert.equal(fullVideoHours({ VIDEO_FULL_DAYS: '400', VIDEO_RETENTION_DAYS: '365' }), 0);
  assert.equal(fullVideoHours({ VIDEO_FULL_HOURS: '0' }), 0);
  assert.equal(fullVideoHours({ VIDEO_FULL_HOURS: 'x' }), 0);
});

test('past the full-video period a meeting with an audio copy keeps the audio; copies follow; meetings without one are untouched', async () => {
  const AUDIO = `https://acc.r2.cloudflarestorage.com/bucket/recordings/${U}/${M}-audio.m4a`;
  const rows = {
    [M]: { id: M, user_id: U, stage_info: { a: 1, audioArchive: AUDIO }, recording_url: 'video' },
    [C]: { id: C, user_id: U2, stage_info: { orgSource: { meetingId: M, userId: U }, audioArchive: AUDIO }, recording_url: 'video' },
  };
  const queries = [], deleted = [];
  const database = async (path, opts = {}) => {
    queries.push(path);
    if (opts.method === 'PATCH') { const id = decodeURIComponent(path.match(/id=eq\.([^&]+)/)[1]); Object.assign(rows[id], opts.body); return []; }
    if (path.includes('orgSource->>meetingId')) return [rows[C]];
    if (path.includes('audioArchive')) return [rows[M], rows[C], { id: M, user_id: U, stage_info: { audioArchive: 'javascript:x' } }];
    return []; // nothing past 365 days
  };
  const r = await expireOldVideos({ env: { VIDEO_RETENTION_DAYS: '365', VIDEO_FULL_HOURS: '24' }, database, now: () => NOW, deleteKeys: async (keys) => { deleted.push(...keys); } });
  assert.deepEqual(r, { enabled: true, days: 365, fullHours: 24, expired: 0, trimmed: 1 });
  const trimQuery = queries.find((q) => q.includes('audioArchive') && q.includes('end_time=lt.'));
  const noEndQuery = queries.find((q) => q.includes('audioArchive') && q.includes('end_time=is.null'));
  assert.match(trimQuery, /stage_info->>audioArchive=not\.is\.null/);
  assert.match(trimQuery, /stage_info->videoTrimmed=is\.null/);
  // counted from the end of the meeting (its start when the end is unknown)
  assert.match(trimQuery, /end_time=lt\.2026-12-12T12%3A00%3A00\.000Z/);
  assert.match(noEndQuery, /end_time=is\.null&start_time=lt\.2026-12-12T12%3A00%3A00\.000Z/);
  assert.deepEqual(deleted, videoKeys(U, M)); // only the video, never the audio
  assert.equal(rows[M].recording_url, AUDIO);
  assert.deepEqual(rows[M].stage_info, { a: 1, audioArchive: AUDIO, videoTrimmed: { at: new Date(NOW).toISOString(), hours: 24 } });
  assert.equal(rows[C].recording_url, AUDIO);
  assert.equal(rows[C].stage_info.videoTrimmed.hours, 24);
});

test('a failed video delete keeps the full video and its link for the next run', async () => {
  const row = { id: M, user_id: U, stage_info: { audioArchive: 'https://x/a.m4a' }, recording_url: 'video' };
  const database = async (path, opts = {}) => { if (opts.method === 'PATCH') throw new Error('must not patch'); return path.includes('audioArchive') ? [row] : []; };
  const r = await expireOldVideos({ env: { VIDEO_FULL_DAYS: '30' }, database, now: () => NOW, deleteKeys: async () => { throw new Error('r2 down'); } });
  assert.equal(r.trimmed, 0);
  assert.equal(row.recording_url, 'video');
});

test('exact-key delete accepts the audio copy of a meeting', async () => {
  const calls = [];
  const env = { R2_ACCOUNT_ID: 'a'.repeat(32), R2_BUCKET: 'bucket', R2_LEGACY_ACCESS_KEY_ID: 'k', R2_LEGACY_SECRET_ACCESS_KEY: 's' };
  await deleteR2Keys([audioKey(U, M)], { env, fetcher: async (url, o) => { calls.push(o.method); return { status: 204 }; } });
  assert.deepEqual(calls, ['DELETE']);
  await assert.rejects(deleteR2Keys([`recordings/${U}/${M}-audio.mp3`], { env, fetcher: async () => ({ status: 204 }) }), /invalid_key/);
});
