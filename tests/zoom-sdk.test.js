// Zoom Meeting SDK bot (captureMode zoom_sdk): SDK JWT, routing and the worker credential endpoint,
// with the database and Zoom boundaries in memory. No real token, network or meeting is involved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { zoomSdkJwt, zoomSdkReady, zoomSdkEnabled, zoomSdkCredentials, ZOOM_SDK_SCOPE } from '../api/lib/zoom-sdk.js';
import { resolveZoomCaptureRoute, zoomSdkCaptureMode } from '../api/lib/zoom-routing.js';
import { createZoomSdkAuthHandler } from '../api/bot/zoom-sdk-auth.js';

const ENV = { ZOOM_CLIENT_ID: 'fixture-client', ZOOM_CLIENT_SECRET: 'fixture-client-secret', BOT_INGEST_SECRET: 'fixture-bot-secret' };
const ready = { id: 'c1', scopes: ['user:read:user', ZOOM_SDK_SCOPE], needs_reconnect: false };
const decode = part => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

test('SDK JWT: HS256 over appKey/iat/exp/tokenExp, exp at least 30 minutes after iat, signed with the client secret', () => {
  const now = Date.parse('2026-12-06T15:00:00Z');
  const jwt = zoomSdkJwt(zoomSdkCredentials(ENV), { now });
  const [head, body, sig] = jwt.split('.');
  assert.deepEqual(decode(head), { alg: 'HS256', typ: 'JWT' });
  const payload = decode(body);
  assert.deepEqual(Object.keys(payload).sort(), ['appKey', 'exp', 'iat', 'tokenExp']);
  assert.equal(payload.appKey, 'fixture-client');
  assert.equal(payload.iat, now / 1000 - 30);
  assert.equal(payload.exp, payload.tokenExp);
  assert.ok(payload.exp - payload.iat >= 1800 && payload.exp - payload.iat <= 48 * 3600);
  assert.equal(sig, createHmac('sha256', 'fixture-client-secret').update(`${head}.${body}`).digest('base64url'));
  assert.equal(decode(zoomSdkJwt(zoomSdkCredentials(ENV), { now, ttlSec: 60 }).split('.')[1]).exp - payload.iat, 1800, 'never below Zoom minimum');
  assert.equal(zoomSdkCredentials({ ...ENV, ZOOM_SDK_KEY: 'k', ZOOM_SDK_SECRET: 's' }).key, 'k');
});

test('SDK readiness: on by default with credentials (ZOOM_SDK_ENABLED=false is the kill switch), and needs an active connection with user:read:token', () => {
  assert.equal(zoomSdkEnabled(ENV), true);
  assert.equal(zoomSdkEnabled({ ...ENV, ZOOM_SDK_ENABLED: 'false' }), false);
  assert.equal(zoomSdkEnabled({ ZOOM_SDK_ENABLED: 'true' }), false, 'no credentials');
  assert.equal(zoomSdkEnabled({ ...ENV, ZOOM_SDK_ENABLED: 'true' }), true);
  assert.equal(zoomSdkReady(ready), true);
  assert.equal(zoomSdkReady({ ...ready, needs_reconnect: true }), false);
  assert.equal(zoomSdkReady({ ...ready, revoked_at: '2026-12-01' }), false);
  assert.equal(zoomSdkReady({ ...ready, scopes: ['user:read:user'] }), false);
  assert.equal(zoomSdkReady(null), false);
});

test('routing: zoom_sdk only for Zoom owners ready for the SDK; otherwise no web bot (with the reason) unless ZOOM_WEB_BOT=1; RTMS selection wins', async () => {
  let reads = 0;
  const getConnection = async () => { reads++; return ready; };
  assert.deepEqual(await resolveZoomCaptureRoute('u', 'zoom', { env: ENV, getConnection }), { mode: 'zoom_sdk' });
  for (const platform of ['google_meet', 'teams']) assert.equal((await resolveZoomCaptureRoute('u', platform, { env: ENV, getConnection })).mode, 'browser');
  reads = 0;
  assert.deepEqual(await resolveZoomCaptureRoute('u', 'zoom', { env: { ...ENV, ZOOM_SDK_ENABLED: 'false' }, getConnection }), { mode: 'unavailable', error: 'zoom_sdk_unavailable' });
  assert.equal(reads, 0, 'kill switch: no connection lookup');
  assert.deepEqual(await resolveZoomCaptureRoute('u', 'zoom', { env: { ZOOM_CLIENT_ID: 'x' }, getConnection }), { mode: 'unavailable', error: 'zoom_sdk_unavailable' }, 'no credentials');
  const cases = [
    [async () => ({ ...ready, scopes: ['user:read:user'] }), { mode: 'unavailable', error: 'zoom_reconnect_required' }],
    [async () => ({ ...ready, revoked_at: '2026-12-01T00:00:00Z' }), { mode: 'unavailable', error: 'zoom_not_connected' }],
    [async () => null, { mode: 'unavailable', error: 'zoom_not_connected' }],
    [async () => { throw new Error('db down'); }, { mode: 'unavailable', error: 'zoom_configuration_unavailable', transient: true }],
  ];
  for (const [lookup, expected] of cases) {
    assert.deepEqual(await resolveZoomCaptureRoute('u', 'zoom', { env: ENV, getConnection: lookup }), expected);
    assert.deepEqual(await resolveZoomCaptureRoute('u', 'zoom', { env: { ...ENV, ZOOM_WEB_BOT: '1' }, getConnection: lookup }), { mode: 'browser' }, 'ZOOM_WEB_BOT=1 restores the old web bot');
  }
  const rtms = await resolveZoomCaptureRoute('u', 'zoom', { env: { ...ENV, ZOOM_RTMS_ROUTING: 'true' }, getState: async () => ({ selected: true, ready: true }), getConnection });
  assert.equal(rtms.mode, 'rtms');
  const unselected = await resolveZoomCaptureRoute('u', 'zoom', { env: { ...ENV, ZOOM_RTMS_ROUTING: 'true' }, getState: async () => ({ selected: false }), getConnection });
  assert.equal(unselected.mode, 'zoom_sdk');
  // RTMS selected but the RTMS scopes were removed from the Zoom app: RTMS reports "not ready", the SDK bot records.
  const noRtmsScopes = async () => ({ selected: true, connected: true, rtmsScopes: false, ready: false });
  assert.deepEqual(await resolveZoomCaptureRoute('u', 'zoom', { env: { ...ENV, ZOOM_RTMS_ROUTING: 'true' }, getState: noRtmsScopes, getConnection }), { mode: 'zoom_sdk' });
  assert.deepEqual(await resolveZoomCaptureRoute('u', 'zoom', { env: { ...ENV, ZOOM_RTMS_ROUTING: 'true' }, getState: noRtmsScopes, getConnection: async () => null }), { mode: 'rtms', ready: false, error: 'zoom_rtms_not_ready' });
  assert.equal(await zoomSdkCaptureMode('u', { env: ENV, getConnection }), 'zoom_sdk');
});

const MEETING = { id: 'meeting-1', user_id: 'owner', meeting_url: 'https://us02web.zoom.us/j/81234567890?pwd=fixture-only' };
async function call({ env = ENV, headers = { 'x-bot-ingest-secret': ENV.BOT_INGEST_SECRET }, body = { meetingId: 'meeting-1' }, method = 'POST',
  meeting = MEETING, connection = ready, obf = async () => 'obf-fixture-token', dbError = false } = {}) {
  const queries = [], obfCalls = [];
  const handler = createZoomSdkAuthHandler({
    env, now: () => Date.parse('2026-12-06T15:00:00Z'),
    database: async (query) => { queries.push(query); if (dbError) throw new Error('db failure with fixture-only url'); return meeting ? [meeting] : []; },
    getConnection: async () => connection,
    getObfToken: async (...args) => { obfCalls.push(args); return obf(...args); },
  });
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(code) { this.code = code; return this; }, json(value) { this.body = value; return this; } };
  await handler({ method, headers, body }, res);
  return { ...res, queries, obfCalls };
}

test('endpoint: issues an SDK JWT and a fresh OBF token for an active Zoom meeting of a ready owner', async () => {
  const r = await call();
  assert.equal(r.code, 200);
  assert.equal(r.headers['Cache-Control'], 'no-store');
  assert.equal(r.body.obfToken, 'obf-fixture-token');
  assert.equal(decode(r.body.sdkJwt.split('.')[1]).appKey, 'fixture-client');
  assert.deepEqual(r.obfCalls, [['owner', '81234567890']]);
  assert.match(r.queries[0], /capture_mode=eq\.inhouse_bot/);
  assert.match(r.queries[0], /status=in\.\(scheduled,joining,in_call,recording\)/);
  assert.equal((await call({ headers: { authorization: `Bearer ${ENV.BOT_INGEST_SECRET}` } })).code, 200);
});

test('endpoint: refuses before any lookup without the bot secret, with the flag off, or with a malformed id', async () => {
  for (const headers of [{}, { 'x-bot-ingest-secret': 'wrong' }, { 'x-bot-ingest-secret': `${ENV.BOT_INGEST_SECRET}x` }]) {
    const r = await call({ headers });
    assert.equal(r.code, 401); assert.equal(r.queries.length, 0);
  }
  assert.equal((await call({ env: { ...ENV, BOT_INGEST_SECRET: '' }, headers: { 'x-bot-ingest-secret': '' } })).code, 401);
  assert.equal((await call({ method: 'GET' })).code, 405);
  const off = await call({ env: { ...ENV, ZOOM_SDK_ENABLED: 'false' } });
  assert.deepEqual([off.code, off.body.error, off.queries.length], [409, 'zoom_sdk_disabled', 0]);
  for (const body of [{}, { meetingId: "x'; drop" }, { meetingId: 'a'.repeat(65) }]) assert.equal((await call({ body })).code, 400);
});

test('endpoint: inactive or non-Zoom meetings, missing connection or scope are clear refusals; no OBF is requested', async () => {
  const cases = [
    [{ meeting: null }, 404, 'meeting_not_active'],
    [{ meeting: { ...MEETING, meeting_url: 'https://meet.google.com/abc-defg-hij' } }, 404, 'meeting_not_active'],
    [{ meeting: { ...MEETING, meeting_url: 'not a url' } }, 404, 'meeting_not_active'],
    [{ connection: null }, 409, 'zoom_not_connected'],
    [{ connection: { ...ready, needs_reconnect: true } }, 409, 'zoom_not_connected'],
    [{ connection: { ...ready, scopes: ['user:read:user'] } }, 409, 'zoom_scope_missing'],
  ];
  for (const [options, code, error] of cases) {
    const r = await call(options);
    assert.deepEqual([r.code, r.body.error], [code, error], JSON.stringify(options));
    assert.equal(r.obfCalls.length, 0);
  }
});

test('endpoint: Zoom failures never leak provider messages or tokens', async () => {
  const fail = (code, message) => async () => { throw Object.assign(new Error(message), { code }); };
  const reconnect = await call({ obf: fail('zoom_reconnect_required', 'refresh token abc123 invalid') });
  assert.deepEqual([reconnect.code, reconnect.body], [409, { error: 'zoom_not_connected' }]);
  const limited = await call({ obf: fail('zoom_rate_limited', 'slow down') });
  assert.deepEqual([limited.code, limited.body], [429, { error: 'zoom_obf_unavailable' }]);
  const broken = await call({ obf: fail('zoom_obf_failed', 'upstream said token=secret') });
  assert.deepEqual([broken.code, broken.body], [502, { error: 'zoom_obf_unavailable' }]);
  const db = await call({ dbError: true });
  assert.deepEqual([db.code, db.body], [503, { error: 'zoom_sdk_auth_unavailable' }]);
});
