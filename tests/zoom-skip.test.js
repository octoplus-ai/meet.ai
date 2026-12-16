// Zoom without the official SDK bot: no web bot is sent (Zoom turns it away every time); calendar meetings are kept
// as 'skipped' with the reason, an armed one is disarmed, and ZOOM_WEB_BOT=1 restores the old behaviour.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { scheduleBot } from '../api/lib/schedule.js';

const ZOOM = 'https://zoom.us/j/12345678901?pwd=fixture-only';
const USER = '22222222-2222-4222-8222-222222222222';
const SDK_ENV = { ZOOM_CLIENT_ID: 'fixture-client', ZOOM_CLIENT_SECRET: 'fixture-client-secret' };
const iso = t => new Date(t).toISOString();

// Supabase REST and the orchestrator, in memory.
async function withBoundary({ env = {}, existing = null, zoomConnection = null, zoomLookupFails = false }, fn) {
  const saved = { ...process.env }, savedFetch = globalThis.fetch;
  const writes = [], stops = [], orchestrator = [];
  Object.assign(process.env, { BOT_ORCHESTRATOR_URL: 'https://orchestrator.test', APP_URL: 'https://app.test', SUPABASE_URL: 'https://db.test', BOT_ENABLED_PLATFORMS: 'google_meet,zoom,teams', ...SDK_ENV, ...env });
  delete process.env.ZOOM_RTMS_ROUTING; if (!('ZOOM_WEB_BOT' in env)) delete process.env.ZOOM_WEB_BOT;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url), method = init.method || 'GET', body = init.body ? JSON.parse(init.body) : undefined;
    const reply = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
    if (u.startsWith('https://orchestrator.test')) {
      if (u.endsWith('/bots/stop-by-meeting')) { stops.push(body.meetingId); return reply({ ok: true }); }
      orchestrator.push({ u, body }); return reply({ ok: true });
    }
    const path = decodeURIComponent(u.replace('https://db.test/rest/v1/', ''));
    if (path.startsWith('zoom_connections?')) return zoomLookupFails ? reply({ code: 'XX000' }, 500) : reply(zoomConnection ? [zoomConnection] : []);
    if (path.startsWith('app_users?')) return reply([]);
    if (method !== 'GET') {
      writes.push({ path, method, body });
      if (method === 'POST') return reply([{ id: 'new', ...body }], 201);
      return reply(existing && path.includes(`id=eq.${existing.id}&status=eq.${existing.status}`) ? [{ ...existing, ...body }] : []);
    }
    if (path.startsWith('meetings?') && path.includes('calendar_event_id=eq.')) return reply(existing ? [existing] : []);
    return reply([]);
  };
  try { return await fn({ writes, stops, orchestrator }); }
  finally { process.env = saved; globalThis.fetch = savedFetch; }
}
const soon = () => iso(Date.now() + 60 * 60000);
const later = () => iso(Date.now() + 90 * 60000);

test('a manual Zoom request without a connection says why and writes nothing', async () => {
  await withBoundary({}, async ({ writes, orchestrator }) => {
    const r = await scheduleBot(USER, { meetingUrl: ZOOM, title: 'Zoom', joinAt: soon(), captureMode: 'hybrid' });
    assert.deepEqual(r, { error: 'zoom_not_connected', status: 409, skipped: true });
    assert.equal(writes.length, 0); assert.equal(orchestrator.length, 0);
  });
});

test('a calendar Zoom meeting without a connection is kept as skipped with the reason; no bot is armed', async () => {
  await withBoundary({}, async ({ writes, orchestrator }) => {
    const r = await scheduleBot(USER, { meetingUrl: ZOOM, title: 'Client call', joinAt: soon(), endAt: later(), calendarEventId: 'ev1', captureMode: 'bot' });
    assert.equal(r.error, 'zoom_not_connected'); assert.equal(r.skipped, true);
    assert.equal(writes.length, 1); assert.equal(writes[0].method, 'POST');
    assert.equal(writes[0].body.status, 'skipped'); assert.equal(writes[0].body.error, 'zoom_not_connected');
    assert.equal(writes[0].body.calendar_event_id, 'ev1'); assert.equal(writes[0].body.stage_info.platform, 'zoom');
    assert.equal(orchestrator.length, 0, 'the web bot is never sent');
  });
});

test('an already armed Zoom web bot is disarmed (guarded) when the owner has no SDK-ready connection', async () => {
  const existing = { id: 'm-armed', status: 'scheduled', error: null, org_primary_id: null, recording_url: null, status_synced_at: iso(Date.now() - 60000) };
  await withBoundary({ existing, zoomConnection: { id: 'c1', scopes: ['user:read:user'], needs_reconnect: false } }, async ({ writes, stops }) => {
    const r = await scheduleBot(USER, { meetingUrl: ZOOM, title: 'Client call', joinAt: soon(), calendarEventId: 'ev1', captureMode: 'bot' });
    assert.equal(r.error, 'zoom_reconnect_required');
    assert.equal(writes.length, 1); assert.match(writes[0].path, /^meetings\?id=eq\.m-armed&status=eq\.scheduled$/);
    assert.deepEqual(writes[0].body.status, 'skipped'); assert.equal(writes[0].body.error, 'zoom_reconnect_required');
    assert.deepEqual(stops, ['m-armed']);
  });
});

test('a recorded meeting is never turned into a skip, and a lookup failure only retries later', async () => {
  const done = { id: 'm-done', status: 'done', error: null, org_primary_id: null, recording_url: 'r2:fixture', status_synced_at: null };
  await withBoundary({ existing: done }, async ({ writes, stops }) => {
    const r = await scheduleBot(USER, { meetingUrl: ZOOM, title: 'x', joinAt: soon(), calendarEventId: 'ev1', captureMode: 'bot' });
    assert.equal(r.already, true); assert.equal(writes.length, 0); assert.equal(stops.length, 0);
  });
  await withBoundary({ zoomLookupFails: true }, async ({ writes }) => {
    const r = await scheduleBot(USER, { meetingUrl: ZOOM, title: 'x', joinAt: soon(), calendarEventId: 'ev1', captureMode: 'bot' });
    assert.deepEqual(r, { error: 'zoom_configuration_unavailable', status: 503 });
    assert.equal(writes.length, 0);
  });
});

test('the SDK-ready owner and the ZOOM_WEB_BOT=1 escape hatch are not skipped', async () => {
  const ready = { id: 'c1', scopes: ['user:read:user', 'user:read:token'], needs_reconnect: false };
  for (const [opts, sdk] of [[{ zoomConnection: ready }, true], [{ env: { ZOOM_WEB_BOT: '1' } }, false]]) {
    await withBoundary(opts, async ({ writes, orchestrator }) => {
      const r = await scheduleBot(USER, { meetingUrl: ZOOM, title: 'x', joinAt: soon(), calendarEventId: 'ev1', captureMode: 'bot' });
      assert.notEqual(r.skipped, true, JSON.stringify(r));
      assert.ok(!writes.some(w => w.body?.status === 'skipped'));
      assert.ok(orchestrator.length >= 1, 'a bot is dispatched');
      assert.equal(orchestrator[0].body?.captureMode === 'zoom_sdk', sdk, 'the SDK owner gets the official SDK bot, the escape hatch the web bot');
    });
  }
});

test('lists and calendar show the Zoom reason; connecting Zoom re-arms the skipped future meetings', () => {
  const meetings = fs.readFileSync(new URL('../api/meetings.js', import.meta.url), 'utf8');
  const reason = new RegExp(meetings.match(/const ZOOM_SKIP_REASON = \/(.+)\/;/)[1]);
  for (const r of ['zoom_not_connected', 'zoom_reconnect_required', 'zoom_sdk_unavailable']) assert.ok(reason.test(r));
  for (const r of ['capture mode extension', 'zoom_configuration_unavailable', 'cancelled or declined']) assert.ok(!reason.test(r));
  const schedule = fs.readFileSync(new URL('../api/lib/schedule.js', import.meta.url), 'utf8');
  assert.match(schedule, /zoom_\(not_connected\|reconnect_required\|sdk_unavailable\)/, 'a skipped Zoom row re-arms once Zoom is connected');
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  for (const key of ['zoomNotConnected', 'zoomReconnectNeeded', 'zoomSdkUnavailable', 'zoomSkippedBanner', 'connectZoom']) assert.ok(app.split(`${key}:`).length >= 3, `${key} in English and Spanish`);
  assert.match(app, /Conectá tu Zoom en Configuración para grabar reuniones de Zoom\./);
});

test('the Zoom texts exist in the 18 other languages, keep {n}, and have no long dashes', async () => {
  const { EXTRA_LANGS } = await import('../src/i18n-extra.js');
  assert.equal(Object.keys(EXTRA_LANGS).length, 18);
  for (const [lang, dict] of Object.entries(EXTRA_LANGS)) {
    for (const key of ['zoomNotConnected', 'zoomReconnectNeeded', 'zoomSdkUnavailable', 'zoomSkippedBanner', 'connectZoom']) {
      assert.ok(typeof dict[key] === 'string' && dict[key].length > 0, `${lang}.${key}`);
      assert.ok(!/[\u2014\u2013]/.test(dict[key]), `${lang}.${key} has a long dash`);
    }
    assert.ok(dict.zoomSkippedBanner.includes('{n}'), `${lang} keeps the count`);
  }
});
