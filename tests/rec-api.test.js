// cost-v2: /api/rec (meetings recorded by the user's browser). Stubbed database and orchestrator only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRecHandler, compactTimeline, ownerNameOf, normSegments, partKey } from '../api/lib/rec.js';

const USER = { id: 'user-1', email: 'ana.perez@example.com', name: '' };
const NOW = Date.parse('2026-12-13T15:00:00Z');

function harness({ rows = [], gate = { allow: true, maxMeetingMin: 240 }, orchFail = false, user = USER } = {}) {
  const calls = [], orchCalls = [], stopped = [];
  const sb = async (path, opts = {}) => {
    calls.push({ path, opts });
    if (opts.method === 'POST' && path === 'meetings') return [{ id: 'new-meeting', ...opts.body }];
    if (opts.method === 'PATCH') {
      const id = (path.match(/id=eq\.([^&]+)/) || [])[1];
      const row = rows.find((r) => r.id === decodeURIComponent(id || ''));
      if (row && /status=eq\./.test(path) && !path.includes(`status=eq.${row.status}`)) return [];
      if (row) Object.assign(row, opts.body);
      return row ? [row] : [];
    }
    if (path.startsWith('meetings?id=eq.')) {
      const id = decodeURIComponent(path.match(/id=eq\.([^&]+)/)[1]);
      return rows.filter((r) => r.id === id && r.user_id === user.id);
    }
    if (path.startsWith('meetings?user_id=eq.')) return rows.filter((r) => r.user_id === user.id && ['scheduled', 'joining', 'in_call', 'recording'].includes(r.status));
    throw new Error('unexpected sb ' + path);
  };
  const orchFetch = async (url, init) => {
    orchCalls.push({ url, body: JSON.parse(init.body), secret: init.headers['x-orch-secret'] });
    if (orchFail) return { ok: false, status: 502, json: async () => ({}) };
    if (url.endsWith('/media/rec-presign')) return { ok: true, json: async () => ({ urls: Object.fromEntries(JSON.parse(init.body).keys.map((k) => [k, 'https://r2.example/' + k + '?sig'])) }) };
    return { ok: true, json: async () => ({ ok: true }) };
  };
  const handler = createRecHandler({
    sb, orchFetch, now: () => NOW, env: { BOT_ORCHESTRATOR_URL: 'https://orch.example', ORCH_SHARED_SECRET: 'fixture-orch' },
    currentUser: async (req) => (req.headers.authorization === 'Bearer ok' ? user : null),
    stopOrchestratorJob: async (id) => { stopped.push(id); },
    recordingGate: async () => gate,
  });
  const call = async (body, { method = 'POST', auth = 'Bearer ok' } = {}) => {
    let status = 0, json = null;
    const res = { setHeader() {}, status(s) { status = s; return this; }, json(j) { json = j; return this; } };
    await handler({ method, headers: { authorization: auth }, body }, res);
    return { status, json };
  };
  return { call, calls, orchCalls, stopped, rows };
}

const extRow = (extra = {}) => ({ id: 'm-ext', user_id: 'user-1', status: 'recording', start_time: new Date(NOW - 20 * 60000).toISOString(), status_synced_at: new Date(NOW - 60000).toISOString(), meeting_url: 'https://meet.google.com/abc-defg-hij', stage_info: { captureVia: 'extension' }, ...extra });

test('auth, method and action are checked first', async () => {
  const h = harness();
  assert.equal((await h.call({ action: 'start' }, { auth: '' })).status, 401);
  assert.equal((await h.call({}, { method: 'GET' })).status, 405);
  assert.equal((await h.call({ action: 'nope' })).status, 400);
});

test('start: creates an inhouse_bot row marked as a browser capture', async () => {
  const h = harness();
  assert.equal((await h.call({ action: 'start', meetingCode: 'bad code' })).status, 400);
  const r = await h.call({ action: 'start', meetingCode: 'ABC-defg-hij', title: 'Entrevista', calendarEventId: 'ev1' });
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.record, r.json.meetingId, r.json.partSeconds], [true, 'new-meeting', 30]);
  const post = h.calls.find((c) => c.opts.method === 'POST').opts.body;
  assert.equal(post.capture_mode, 'inhouse_bot');
  assert.equal(post.status, 'recording');
  assert.equal(post.meeting_url, 'https://meet.google.com/abc-defg-hij');
  assert.deepEqual(post.stage_info, { captureVia: 'extension' });
  assert.equal(post.calendar_event_id, 'ev1');
});

test('start: never double-records (bot in call, colleague capture, resumed browser capture) and respects the plan gate', async () => {
  const live = harness({ rows: [{ id: 'bot', user_id: 'user-1', status: 'recording', start_time: new Date(NOW).toISOString(), capture_mode: 'inhouse_bot', stage_info: {} }] });
  assert.deepEqual((await live.call({ action: 'start', meetingCode: 'abc-defg-hij' })).json, { ok: true, record: false, reason: 'bot_active', meetingId: 'bot' });
  const follower = harness({ rows: [{ id: 'f', user_id: 'user-1', status: 'scheduled', start_time: new Date(NOW).toISOString(), org_primary_id: 'p', capture_mode: 'inhouse_bot' }] });
  assert.equal((await follower.call({ action: 'start', meetingCode: 'abc-defg-hij' })).json.reason, 'colleague_recording');
  const resumed = harness({ rows: [extRow()] });
  const r = await resumed.call({ action: 'start', meetingCode: 'abc-defg-hij' });
  assert.deepEqual([r.json.record, r.json.resumed, r.json.meetingId], [true, true, 'm-ext']);
  const limited = harness({ gate: { allow: false, reason: 'monthly recording limit reached' } });
  assert.equal((await limited.call({ action: 'start', meetingCode: 'abc-defg-hij' })).json.reason, 'limit');
});

test('start: a bot about to join hands the meeting row to the browser and its job is cancelled', async () => {
  const armed = { id: 'armed', user_id: 'user-1', status: 'joining', start_time: new Date(NOW - 60000).toISOString(), capture_mode: 'inhouse_bot', stage_info: { foo: 1 } };
  const h = harness({ rows: [armed] });
  const r = await h.call({ action: 'start', meetingCode: 'abc-defg-hij' });
  assert.deepEqual([r.json.record, r.json.tookOverBot, r.json.meetingId], [true, true, 'armed']);
  assert.deepEqual(h.stopped, ['armed']);
  assert.equal(armed.status, 'recording');
  assert.deepEqual(armed.stage_info, { foo: 1, captureVia: 'extension' });
  const later = harness({ rows: [{ ...armed, status: 'scheduled', start_time: new Date(NOW + 3 * 3600000).toISOString() }] });
  assert.equal((await later.call({ action: 'start', meetingCode: 'abc-defg-hij' })).json.meetingId, 'new-meeting', 'a later meeting keeps its bot');
});

test('start: a hybrid-held notetaker (the click came during the countdown) hands the row to the browser, no second bot', async () => {
  const hold = { kind: 'hold', at: new Date(NOW - 30000).toISOString(), until: new Date(NOW + 90000).toISOString(), start: new Date(NOW).toISOString() };
  const held = { id: 'held', user_id: 'user-1', status: 'scheduled', start_time: new Date(NOW).toISOString(), capture_mode: 'inhouse_bot', stage_info: { platform: 'google_meet', hybridHold: hold } };
  const h = harness({ rows: [held] });
  const r = await h.call({ action: 'start', meetingCode: 'abc-defg-hij' });
  assert.deepEqual([r.json.record, r.json.tookOverBot, r.json.meetingId], [true, true, 'held']);
  assert.deepEqual(h.stopped, ['held']);
  assert.equal(held.status, 'recording', 'no longer in the pending feed');
  assert.equal(held.stage_info.captureVia, 'extension');
  // The notetaker made it into the call first: the extension does not start.
  const inCall = harness({ rows: [{ ...held, id: 'bot', status: 'in_call', stage_info: { platform: 'google_meet', hybridHold: hold } }] });
  assert.equal((await inCall.call({ action: 'start', meetingCode: 'abc-defg-hij' })).json.reason, 'bot_active');
});

test('parts: presigned PUT slots for the exact part keys, owner-only, length-capped', async () => {
  const h = harness({ rows: [extRow()] });
  const r = await h.call({ action: 'parts', meetingId: 'm-ext', track: 'av', seg: 1, from: 4, count: 2 });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.urls.map((u) => u.n), [4, 5]);
  assert.equal(h.orchCalls[0].secret, 'fixture-orch');
  assert.deepEqual(h.orchCalls[0].body.keys, ['rec-parts/user-1/m-ext/av-s01-p000004.webm', 'rec-parts/user-1/m-ext/av-s01-p000005.webm']);
  assert.equal((await h.call({ action: 'parts', meetingId: 'm-ext', track: 'video', seg: 0, from: 0, count: 1 })).status, 400);
  assert.equal((await h.call({ action: 'parts', meetingId: 'm-ext', track: 'av', seg: 0, from: 0, count: 21 })).status, 400);
  assert.equal((await h.call({ action: 'parts', meetingId: 'other', track: 'av', seg: 0, from: 0, count: 1 })).status, 404);
  const old = harness({ rows: [extRow({ start_time: new Date(NOW - 256 * 60000).toISOString() })] });
  assert.equal((await old.call({ action: 'parts', meetingId: 'm-ext', track: 'av', seg: 0, from: 0, count: 1 })).json.error, 'time_limit');
  const swept = harness({ rows: [extRow({ status: 'processing' })] });
  assert.equal((await swept.call({ action: 'parts', meetingId: 'm-ext', track: 'mic', seg: 0, from: 0, count: 1 })).status, 200, 'stale-sweep flip does not block uploads');
});

test('heartbeat keeps the meeting live until finish', async () => {
  const row = extRow({ status: 'processing' });
  const h = harness({ rows: [row] });
  assert.deepEqual((await h.call({ action: 'heartbeat', meetingId: 'm-ext' })).json, { ok: true });
  assert.equal(row.status, 'recording');
  row.stage_info = { captureVia: 'extension', recFinished: true };
  assert.equal((await h.call({ action: 'heartbeat', meetingId: 'm-ext' })).json.finished, true);
});

test('finish: processing + one orchestrator launch with the manifest; failures can be retried', async () => {
  const row = extRow();
  const h = harness({ rows: [row], user: { ...USER, name: 'Ana Perez' } });
  const body = { action: 'finish', meetingId: 'm-ext', durationSec: 1201.6, startedAt: '2026-12-13T14:40:00Z', endedAt: '2026-12-13T15:00:00Z', micOk: true,
    segments: { av: [{ seg: 0, parts: 40 }], mic: [{ seg: 0, parts: 3 }] }, rosterNames: ['Ana Perez', 'Luis', ''], speakerTimeline: [{ t: 0, name: 'Ana Perez' }, { t: 5, name: 'Luis' }, { t: 5.2, name: 'Ana Perez' }, { t: 30, name: 'Luis' }] };
  const r = await h.call(body);
  assert.deepEqual(r.json, { ok: true });
  assert.equal(row.status, 'processing');
  assert.equal(row.duration_min, 20);
  assert.deepEqual(row.stage_info.extension.parts, { av: 40, mic: 3 });
  const launch = h.orchCalls.find((c) => c.url.endsWith('/media/rec-process')).body;
  assert.equal(launch.ownerName, 'Ana Perez');
  assert.equal(launch.meetingUrl, 'https://meet.google.com/abc-defg-hij');
  assert.deepEqual(launch.manifest.segments, { av: [{ seg: 0, parts: 40 }], mic: [{ seg: 0, parts: 3 }] });
  assert.deepEqual(launch.manifest.speakerTimeline, [{ t: 0, name: 'Ana Perez' }, { t: 30, name: 'Luis' }], 'the 0.2 s blip is dropped');
  assert.deepEqual(launch.manifest.rosterNames, ['Ana Perez', 'Luis']);
  assert.equal((await h.call(body)).json.alreadyFinished, true, 'a repeated finish launches nothing');
  assert.equal(h.orchCalls.filter((c) => c.url.endsWith('/media/rec-process')).length, 1);

  const failing = harness({ rows: [extRow()], orchFail: true });
  assert.equal((await failing.call(body)).status, 502);
  assert.equal(failing.rows[0].stage_info.recFinished, false, 'retry allowed');
  const empty = harness({ rows: [extRow()] });
  assert.equal((await empty.call({ ...body, segments: { av: [] } })).json.empty, true);
  assert.equal(empty.rows[0].status, 'error');
});

test('abort marks the browser capture skipped', async () => {
  const row = extRow();
  const h = harness({ rows: [row] });
  assert.deepEqual((await h.call({ action: 'abort', meetingId: 'm-ext' })).json, { ok: true });
  assert.equal(row.status, 'skipped');
  assert.equal(row.stage_info.recAborted, true);
});

test('helpers: segments, part keys, owner name, timeline compaction', () => {
  assert.deepEqual(normSegments([{ seg: 2, parts: 1 }, { seg: 0, parts: 3 }, { seg: 0, parts: 1 }, { seg: 'x', parts: 1 }]), [{ seg: 0, parts: 3 }, { seg: 2, parts: 1 }]);
  assert.equal(partKey('u', 'm', 'mic', 3, 12), 'rec-parts/u/m/mic-s03-p000012.webm');
  assert.equal(ownerNameOf({ email: 'ana.perez@x.com' }), 'Ana Perez');
  assert.equal(ownerNameOf({ name: ' Luis ' }), 'Luis');
  const many = Array.from({ length: 12000 }, (_, i) => ({ t: i, name: i % 2 ? 'A' : 'B' }));
  assert.ok(compactTimeline(many).length <= 5000);
  assert.deepEqual(compactTimeline([{ t: 3, name: 'B' }, { t: 1, name: 'A' }, { t: 1, name: 'A' }]), [{ t: 1, name: 'A' }, { t: 3, name: 'B' }]);
});
