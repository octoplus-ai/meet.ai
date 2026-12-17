// Hybrid capture: who records a meeting and when the notetaker waits for a click on the extension icon.
// Pure decision logic first (the whole decision table), then the endpoints with in-memory boundaries.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {
  effectiveCaptureMode, captureModeSource, hybridWaitMin, normalizeWaitMin, decideHybridHold, pendingPlan, holdOf,
  holdView, loadCaptureModes, sendsBot, PREBOOT_MS, KNOCK_BEFORE_MS,
} from '../api/lib/capture-mode.js';
import * as captureMode from '../api/lib/capture-mode.js';
import { normalizeSettings } from '../api/lib/org-settings.js';
import { applyHybrid } from '../api/meet-presence.js';
import { disarmForExtension, scheduleBot } from '../api/lib/schedule.js';
import { requireEnabledMeeting, meetingLimitMinutes } from '../shared/meeting-platform.js';
import * as recapPrefs from '../api/lib/recap-prefs.js';
import { externalSharingAllowed } from '../api/lib/org-settings.js';
import { withoutColumn } from '../api/lib/supa.js';
import * as calendarGuests from '../api/lib/calendar-guests.js';

const MIN = 60000;
const NOW = Date.parse('2026-12-16T20:00:00.000Z');
const iso = (t) => new Date(t).toISOString();
const MEET = 'https://meet.google.com/abc-defg-hij';
const ZOOM = 'https://zoom.us/j/12345678901?pwd=fixture-only';
const ORG = '11111111-1111-4111-8111-111111111111';
const row = (extra = {}) => ({
  id: 'm1', user_id: 'u1', capture_mode: 'inhouse_bot', org_primary_id: null, meeting_url: MEET,
  status: 'scheduled', start_time: iso(NOW + 5 * MIN), status_synced_at: iso(NOW - MIN), stage_info: { platform: 'google_meet' }, ...extra,
});

// ---------- mode ----------
test('mode: the company policy wins, else the person, else bot (modo Read.ai); invalid values never count', () => {
  const org = { id: ORG, settings: { captureMode: 'extension' } };
  assert.equal(effectiveCaptureMode({ org_id: ORG, policy: { captureMode: 'bot' } }, org), 'extension');
  assert.equal(captureModeSource({ org_id: ORG }, org), 'org');
  assert.equal(effectiveCaptureMode({ org_id: ORG, policy: { captureMode: 'bot' } }, { id: ORG, settings: {} }), 'bot', 'company without a choice = bot');
  assert.equal(effectiveCaptureMode({ org_id: null, policy: { captureMode: 'bot' } }, null), 'bot');
  assert.equal(effectiveCaptureMode({ org_id: 'other', policy: { captureMode: 'bot' } }, org), 'bot', 'another company never applies');
  assert.equal(captureModeSource({ org_id: null }, null), 'user');
  assert.equal(effectiveCaptureMode({ policy: { captureMode: 'robot' } }, null), 'bot');
  assert.equal(effectiveCaptureMode(null, null), 'bot');
  assert.equal(effectiveCaptureMode({ org_id: null, policy: { captureMode: 'hybrid' } }, null), 'hybrid', 'an explicit choice is kept');
  assert.equal(effectiveCaptureMode({ org_id: ORG }, { id: ORG, settings: { captureMode: 'hybrid' } }), 'hybrid', 'a company choice is kept');
  assert.equal(sendsBot('hybrid'), true); assert.equal(sendsBot('bot'), true); assert.equal(sendsBot('extension'), false);
});

test('wait minutes: company 1-10, else HYBRID_WAIT_MIN, else 2', () => {
  assert.equal(normalizeWaitMin(undefined), 2); assert.equal(normalizeWaitMin(null), 2); assert.equal(normalizeWaitMin(''), 2);
  assert.equal(normalizeWaitMin(0), 1); assert.equal(normalizeWaitMin(99), 10); assert.equal(normalizeWaitMin('3'), 3);
  const org = { id: ORG, settings: { hybridWaitMin: 5 } };
  assert.equal(hybridWaitMin({ org_id: ORG }, org, { HYBRID_WAIT_MIN: '4' }), 5);
  assert.equal(hybridWaitMin({ org_id: null }, null, { HYBRID_WAIT_MIN: '4' }), 4);
  assert.equal(hybridWaitMin({ org_id: null }, null, {}), 2);
  assert.deepEqual([normalizeSettings({}).captureMode, normalizeSettings({}).hybridWaitMin], ['bot', 2]);
  assert.deepEqual([normalizeSettings({ captureMode: 'nope', hybridWaitMin: 50 }).captureMode, normalizeSettings({ hybridWaitMin: 50 }).hybridWaitMin], ['bot', 10]);
  assert.equal(normalizeSettings({ captureMode: 'hybrid' }).captureMode, 'hybrid');
});

// ---------- the hold decision (meet-presence?hybrid=1) ----------
test('hold: only hybrid Meet notetaker rows that are still waiting; one hold per meeting', () => {
  const d = (r, mode = 'hybrid', now = NOW) => decideHybridHold(r, { mode, now, waitMs: 2 * MIN });
  for (const [why, r, mode] of [
    ['bot mode', row(), 'bot'], ['extension mode', row(), 'extension'], ['no row', null, 'hybrid'],
    ['browser recording', row({ stage_info: { captureVia: 'extension' } })], ['colleague follower', row({ org_primary_id: 'p1' })],
    ['Zoom', row({ meeting_url: ZOOM, stage_info: { platform: 'zoom' } })], ['RTMS', row({ capture_mode: 'zoom_rtms' })],
    ['in the call', row({ status: 'in_call' })], ['recording', row({ status: 'recording' })], ['done', row({ status: 'done' })],
    ['error', row({ status: 'error' })], ['skipped', row({ status: 'skipped' })],
    ['more than 30 min early', row({ start_time: iso(NOW + 31 * MIN) })], ['more than 60 min late', row({ start_time: iso(NOW - 61 * MIN) })],
  ]) assert.equal(d(r, mode).action, 'none', why);
});

test('hold: early or on time, the notetaker that has not knocked is held until start + wait', () => {
  const early = decideHybridHold(row(), { mode: 'hybrid', now: NOW, waitMs: 2 * MIN });
  assert.equal(early.action, 'hold');
  assert.equal(early.hold.until, iso(NOW + 7 * MIN), 'joined 5 min early: the countdown ends 2 min after the start');
  assert.equal(early.hold.start, row().start_time);
  // Late with a 'scheduled' row (no worker has reported yet): counted from now.
  const late = decideHybridHold(row({ start_time: iso(NOW - 3 * MIN) }), { mode: 'hybrid', now: NOW, waitMs: 2 * MIN });
  assert.equal(late.action, 'hold'); assert.equal(late.hold.until, iso(NOW + 2 * MIN));
  // A booted worker ('joining') well before its start has not asked to join yet.
  const booted = decideHybridHold(row({ status: 'joining', start_time: iso(NOW + 2 * MIN) }), { mode: 'hybrid', now: NOW, waitMs: 2 * MIN });
  assert.equal(booted.action, 'hold');
});

test('hold: a notetaker already in the lobby is never cancelled, only admitted after the countdown', () => {
  for (const start of [NOW + 60 * 1000, NOW, NOW - 10 * MIN]) {
    const d = decideHybridHold(row({ status: 'joining', start_time: iso(start) }), { mode: 'hybrid', now: NOW, waitMs: 3 * MIN });
    assert.equal(d.action, 'lobby', iso(start));
    assert.equal(d.hold.until, iso(NOW + 3 * MIN));
  }
});

test('hold: made once; a meeting moved in the calendar never inherits an old hold', () => {
  const hold = { kind: 'hold', at: iso(NOW - MIN), until: iso(NOW + MIN), start: iso(NOW + 5 * MIN) };
  const again = decideHybridHold(row({ stage_info: { platform: 'google_meet', hybridHold: hold } }), { mode: 'hybrid', now: NOW });
  assert.equal(again.action, 'existing'); assert.equal(again.hold.until, hold.until);
  const moved = row({ start_time: iso(NOW + 20 * MIN), stage_info: { platform: 'google_meet', hybridHold: hold } });
  assert.equal(holdOf(moved), null);
  assert.equal(decideHybridHold(moved, { mode: 'hybrid', now: NOW, waitMs: 2 * MIN }).action, 'hold');
  assert.equal(holdOf(row({ stage_info: { hybridHold: { kind: 'weird', until: 'x' } } })), null);
  assert.deepEqual(holdView(hold, NOW), { kind: 'hold', until: hold.until, active: true, remainingMs: MIN });
  assert.equal(holdView(hold, NOW + 2 * MIN).active, false);
});

// ---------- the pending feed (who gets a notetaker, and when) ----------
test('pending: extension mode never sends a notetaker, on any platform', () => {
  for (const platform of ['google_meet', 'zoom', 'teams']) assert.equal(pendingPlan(row(), { mode: 'extension', platform, now: NOW }).include, false, platform);
});

test('pending: a held row stays out until shortly before the countdown ends, then knocks right at the end', () => {
  const until = NOW + 5 * MIN;
  const held = row({ start_time: iso(NOW - MIN), stage_info: { platform: 'google_meet', hybridHold: { kind: 'hold', until: iso(until), start: iso(NOW - MIN) } } });
  assert.deepEqual(pendingPlan(held, { mode: 'hybrid', platform: 'google_meet', now: NOW }), { include: false, reason: 'hybrid_hold' });
  assert.equal(pendingPlan(held, { mode: 'hybrid', platform: 'google_meet', now: until - PREBOOT_MS - 1 }).include, false);
  const due = pendingPlan(held, { mode: 'hybrid', platform: 'google_meet', now: until - PREBOOT_MS });
  assert.deepEqual(due, { include: true, joinAt: iso(until + KNOCK_BEFORE_MS) }, 'the worker knocks 60 s before joinAt = at the end of the countdown');
  // Long after the countdown: joinAt in the past = boot now.
  assert.ok(Date.parse(pendingPlan(held, { mode: 'hybrid', platform: 'google_meet', now: until + 30 * MIN }).joinAt) < until + 30 * MIN);
  // Switched to 'bot' meanwhile: the hold no longer applies.
  assert.deepEqual(pendingPlan(held, { mode: 'bot', platform: 'google_meet', now: NOW }), { include: true, joinAt: held.start_time });
});

test('pending: no hold, a lobby hold, a moved meeting or Zoom keep today\'s behaviour', () => {
  const plain = row();
  assert.deepEqual(pendingPlan(plain, { mode: 'hybrid', platform: 'google_meet', now: NOW }), { include: true, joinAt: plain.start_time });
  const lobby = row({ stage_info: { hybridHold: { kind: 'lobby', until: iso(NOW + MIN), start: plain.start_time } } });
  assert.equal(pendingPlan(lobby, { mode: 'hybrid', platform: 'google_meet', now: NOW }).include, true);
  const moved = row({ start_time: iso(NOW + HOUR()), stage_info: { hybridHold: { kind: 'hold', until: iso(NOW + MIN), start: plain.start_time } } });
  assert.deepEqual(pendingPlan(moved, { mode: 'hybrid', platform: 'google_meet', now: NOW }), { include: true, joinAt: moved.start_time });
  const zoom = row({ meeting_url: ZOOM, stage_info: { hybridHold: { kind: 'hold', until: iso(NOW + MIN), start: plain.start_time } } });
  assert.equal(pendingPlan(zoom, { mode: 'hybrid', platform: 'zoom', now: NOW }).include, true);
  for (const mode of ['hybrid', 'bot', undefined]) assert.equal(pendingPlan(plain, { mode, platform: 'zoom', now: NOW }).include, true, String(mode));
});
function HOUR() { return 60 * MIN; }

test('pending: modes are loaded per owner and company; a failed lookup keeps the notetaker', async () => {
  const db = async (q) => {
    if (q.startsWith('app_users?')) return [{ id: 'a', org_id: ORG, policy: { captureMode: 'bot' } }, { id: 'b', org_id: null, policy: { captureMode: 'extension' } }, { id: 'c', org_id: null, policy: null }];
    if (q.startsWith('organizations?')) return [{ id: ORG, settings: { captureMode: 'extension' } }];
    throw new Error('unexpected ' + q);
  };
  assert.deepEqual({ ...(await loadCaptureModes(db, ['a', 'b', 'c', 'd', 'a'])) }, { a: 'extension', b: 'extension', c: 'bot', d: 'bot' });
  assert.deepEqual({ ...(await loadCaptureModes(async () => { throw new Error('down'); }, ['a'])) }, { a: 'bot' });
  assert.deepEqual({ ...(await loadCaptureModes(db, [])) }, {});
});

// The real pending handler (imports stripped) with only the database mocked.
async function feed({ rows, users = [], orgs = [], now }) {
  const strip = (name) => fs.readFileSync(new URL(`../api/${name}`, import.meta.url), 'utf8').replace(/^import .*;\r?\n/gm, '').replace(/\bexport default /g, '').replace(/\bexport (?=(?:async )?function|const)/g, '');
  const RealDate = Date;
  class FixedDate extends RealDate { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } }
  const ctx = vm.createContext({ Date: FixedDate, URL, encodeURIComponent, requireEnabledMeeting, meetingLimitMinutes,
    zoomSdkRoute: async (uid) => uid === 'u-hyb' ? { mode: 'zoom_sdk' } : { mode: 'unavailable', error: 'zoom_not_connected' }, stopOrchestratorJob: async () => {},
    process: { env: { BOT_INGEST_SECRET: 'fixture-only', BOT_ENABLED_PLATFORMS: 'google_meet,zoom,teams' } },
    sb: async (q, r = {}) => {
      if (q.startsWith('app_users?')) return users;
      if (q.startsWith('organizations?')) return orgs;
      if (r.method === 'PATCH') return [];
      return rows;
    } });
  for (const name of ['lib/internal-plan.js', 'lib/plan.js', 'lib/capture-mode.js', 'bot/pending.js']) vm.runInContext(strip(name), ctx, { filename: name });
  const res = { status(n) { this.code = n; return this; }, json(v) { this.body = v; return this; } };
  await ctx.handler({ headers: { authorization: 'Bearer fixture-only' } }, res);
  return res;
}

test('pending feed: extension owners are left out, held rows wait, the rest are armed as before', async () => {
  const now = Date.now();
  const start = iso(now - MIN);
  const rows = [
    row({ id: 'ext', user_id: 'u-ext', start_time: start }),
    row({ id: 'held', user_id: 'u-hyb', start_time: start, stage_info: { platform: 'google_meet', hybridHold: { kind: 'hold', until: iso(now + 5 * MIN), start } } }),
    row({ id: 'due', user_id: 'u-hyb', start_time: start, stage_info: { platform: 'google_meet', hybridHold: { kind: 'hold', until: iso(now + MIN), start } } }),
    row({ id: 'plain', user_id: 'u-hyb', start_time: start }),
    row({ id: 'zoom-ext', user_id: 'u-org', meeting_url: ZOOM, start_time: start, stage_info: { platform: 'zoom' } }),
    row({ id: 'zoom-hyb', user_id: 'u-hyb', meeting_url: ZOOM, start_time: start, stage_info: { platform: 'zoom' } }),
  ];
  const users = [{ id: 'u-ext', policy: { captureMode: 'extension' } }, { id: 'u-hyb', policy: { captureMode: 'hybrid' } }, { id: 'u-org', org_id: ORG, policy: { captureMode: 'bot' } }];
  const res = await feed({ rows, users, orgs: [{ id: ORG, settings: { captureMode: 'extension' } }], now });
  assert.equal(res.code, 200);
  const byId = Object.fromEntries(res.body.pending.map((p) => [p.meetingId, p]));
  assert.deepEqual(Object.keys(byId).sort(), ['due', 'plain', 'zoom-hyb']);
  assert.equal(byId.plain.joinAt, start);
  assert.equal(byId.due.joinAt, iso(now + MIN + KNOCK_BEFORE_MS));
  assert.equal(byId['zoom-hyb'].captureMode, 'zoom_sdk', 'hybrid owners keep the official Zoom SDK bot');
});

// ---------- meet-presence?hybrid=1 ----------
function presenceDb(current) {
  const writes = [];
  const database = async (q, r = {}) => {
    if (r.method === 'PATCH') {
      writes.push({ q, body: r.body });
      return current.status === q.match(/status=eq\.([a-z_]+)/)[1] ? [{ ...current, ...r.body }] : [];
    }
    throw new Error('unexpected ' + q);
  };
  return { database, writes };
}

test('presence: hybrid and not knocked yet -> hold written (guarded), notetaker job cancelled, countdown returned', async () => {
  const m = row();
  const { database, writes } = presenceDb(m);
  const stops = [];
  const out = await applyHybrid({ id: 'u1', org_id: null, policy: { captureMode: 'hybrid' } }, m, { database, stopJob: async (id) => { stops.push(id); }, env: {}, now: NOW });
  assert.equal(out.mode, 'hybrid'); assert.equal(out.waitMin, 2);
  assert.deepEqual(out.hold, { kind: 'hold', until: iso(NOW + 7 * MIN), active: true, remainingMs: 7 * MIN });
  assert.equal(writes.length, 1);
  assert.match(writes[0].q, /^meetings\?id=eq\.m1&status=eq\.scheduled&status_synced_at=eq\./);
  assert.equal(writes[0].body.status, 'scheduled');
  assert.equal(writes[0].body.stage_info.platform, 'google_meet', 'other stage_info kept');
  assert.equal(writes[0].body.stage_info.hybridHold.kind, 'hold');
  assert.deepEqual(stops, ['m1']);
});

test('presence: a notetaker in the lobby is not cancelled; a changed row is left alone', async () => {
  const lobby = row({ status: 'joining', start_time: iso(NOW - MIN) });
  const a = presenceDb(lobby); const stops = [];
  const out = await applyHybrid({ id: 'u1', policy: { captureMode: 'hybrid' } }, lobby, { database: a.database, stopJob: async (id) => stops.push(id), env: { HYBRID_WAIT_MIN: '3' }, now: NOW });
  assert.equal(out.hold.kind, 'lobby'); assert.equal(out.hold.remainingMs, 3 * MIN);
  assert.equal(a.writes[0].body.status, undefined, 'status untouched');
  assert.deepEqual(stops, []);
  // The notetaker was admitted between the read and the write: the guarded PATCH matches nothing.
  const raced = row();
  const b = presenceDb({ ...raced, status: 'in_call' });
  const out2 = await applyHybrid({ id: 'u1', policy: { captureMode: 'hybrid' } }, raced, { database: b.database, stopJob: async (id) => stops.push(id), env: {}, now: NOW });
  assert.equal(out2.hold, null); assert.deepEqual(stops, []);
});

test('presence: bot and extension modes, an existing hold and a company policy never write', async () => {
  const fail = async () => { throw new Error('no write expected'); };
  const noStop = async () => { throw new Error('no stop expected'); };
  const bot = await applyHybrid({ id: 'u1', policy: { captureMode: 'bot' } }, row(), { database: fail, stopJob: noStop, env: {}, now: NOW });
  assert.deepEqual(bot, { mode: 'bot', waitMin: 2, hold: null });
  const org = { id: ORG, settings: { captureMode: 'extension', hybridWaitMin: 4 } };
  const ext = await applyHybrid({ id: 'u1', org_id: ORG, policy: { captureMode: 'hybrid' } }, row(), { database: fail, stopJob: noStop, getOrg: async () => org, env: {}, now: NOW });
  assert.deepEqual(ext, { mode: 'extension', waitMin: 4, hold: null });
  const hold = { kind: 'hold', until: iso(NOW + MIN), start: row().start_time };
  const again = await applyHybrid({ id: 'u1', policy: { captureMode: 'hybrid' } }, row({ stage_info: { hybridHold: hold } }), { database: fail, stopJob: noStop, env: {}, now: NOW });
  assert.equal(again.hold.remainingMs, MIN);
  const none = await applyHybrid({ id: 'u1', policy: { captureMode: 'hybrid' } }, null, { database: fail, stopJob: noStop, env: {}, now: NOW });
  assert.equal(none.hold, null);
});

test('presence (modo Read.ai): with no choice at all the mode is bot, nothing is held or cancelled, no banner', async () => {
  const fail = async () => { throw new Error('no write expected'); };
  const noStop = async () => { throw new Error('no stop expected'); };
  for (const r of [row(), row({ status: 'joining', start_time: iso(NOW - MIN) })]) {
    const out = await applyHybrid({ id: 'u1', org_id: null, policy: {} }, r, { database: fail, stopJob: noStop, env: {}, now: NOW });
    assert.deepEqual(out, { mode: 'bot', waitMin: 2, hold: null });
  }
  const org = { id: ORG, settings: {} };
  const member = await applyHybrid({ id: 'u1', org_id: ORG, policy: {} }, row(), { database: fail, stopJob: noStop, getOrg: async () => org, env: {}, now: NOW });
  assert.deepEqual(member, { mode: 'bot', waitMin: 2, hold: null });
  // The extension shows its countdown banner (and holds back the auto-admit) only while a hold is active.
  const meet = fs.readFileSync(new URL('../extension/meet.js', import.meta.url), 'utf8');
  assert.match(meet, /const hybridWaiting = \(\) => !!\(hybrid && hybrid\.hold && holdEndsAt > Date\.now\(\)\);/);
  assert.match(meet, /if \(hybridWaiting\(\) && ACTIVE\.has\(state\.status\) && !recActive\(\)\) showBar\("hybrid"\);/);
});

test('presence: only the 3.1 extension asks for the hold (hybrid=1); older clients get the same answer as before', () => {
  const src = fs.readFileSync(new URL('../api/meet-presence.js', import.meta.url), 'utf8');
  assert.match(src, /req\.query\?\.hybrid === "1"/);
  assert.match(src, /\.\.\.\(hybrid \? \{ hybrid \} : \{\}\)/);
  const bg = fs.readFileSync(new URL('../extension/bg.js', import.meta.url), 'utf8');
  assert.match(bg, /\/api\/meet-presence\?code=" \+ encodeURIComponent\(msg\.code\) \+ "&hybrid=1"/);
});

// ---------- scheduling ----------
test('scheduling: extension mode never creates a row or calls the orchestrator', async () => {
  const saved = { ...process.env }, savedFetch = globalThis.fetch;
  process.env.BOT_ORCHESTRATOR_URL = 'https://orchestrator.test'; process.env.APP_URL = 'https://app.test';
  globalThis.fetch = async (u) => { throw new Error('unexpected request ' + u); };
  try {
    const r = await scheduleBot('u1', { meetingUrl: MEET, title: 'x', joinAt: iso(Date.now() + HOUR()), captureMode: 'extension' });
    assert.deepEqual(r, { error: 'capture_mode_extension', status: 409 });
    const z = await scheduleBot('u1', { meetingUrl: ZOOM, title: 'x', joinAt: iso(Date.now() + HOUR()), captureMode: 'extension' });
    assert.ok(z.error === 'capture_mode_extension' || z.error === 'platform_disabled');
  } finally { process.env = saved; globalThis.fetch = savedFetch; }
});

test('scheduling: switching to extension cancels future notetakers only (guarded), and they come back when switching back', async () => {
  const writes = [], stops = [];
  const database = async (q, r = {}) => {
    if (!r.method) { assert.match(q, /status=eq\.scheduled&start_time=gt\./); return [{ id: 'f1' }, { id: 'f2' }]; }
    writes.push({ q, body: r.body });
    return q.includes('f2') ? [] : [{ id: 'f1' }]; // f2 started meanwhile
  };
  assert.equal(await disarmForExtension('u1', { database, stopJob: async (id) => stops.push(id), now: NOW }), 1);
  assert.deepEqual(stops, ['f1']);
  assert.equal(writes[0].body.status, 'skipped');
  assert.equal(writes[0].body.error, 'capture mode extension');
  assert.match(writes[0].q, /status=eq\.scheduled$/);
  const src = fs.readFileSync(new URL('../api/lib/schedule.js', import.meta.url), 'utf8');
  assert.match(src, /cancelled or declined\|capture mode extension/, 'a disarmed future event re-arms like a restored invitation');
});

// ---------- settings ----------
function loadSettings(sb) {
  const source = fs.readFileSync(new URL('../api/settings.js', import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace('export default async function handler', 'async function handler');
  const ctx = vm.createContext({ ...recapPrefs, externalSharingAllowed, withoutColumn, ...captureMode, ...calendarGuests, process: { env: {} }, parseCookies: () => ({ om_session: 'fixture' }), sb });
  vm.runInContext(source, ctx);
  return ctx.handler;
}
const res = () => ({ code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = JSON.parse(JSON.stringify(b)); } });

test('settings: people without a company choose their mode; members follow the company and their copy is dropped', async () => {
  const state = { user: { id: 'u1', org_id: null, policy: { autoJoin: true } } };
  const patches = [];
  const sb = async (q, r = {}) => {
    if (q.startsWith('sessions?')) return [{ user_id: 'u1' }];
    if (r.method === 'PATCH') { patches.push(r.body); Object.assign(state.user, r.body); return []; }
    if (q.startsWith('organizations?')) return [{ id: ORG, name: 'Acme', bot_name: 'Acme bot', settings: { captureMode: 'bot', hybridWaitMin: 3 } }];
    if (q.startsWith('app_users?')) return [state.user];
    return [];
  };
  const handler = loadSettings(sb);
  let r = res(); await handler({ method: 'GET', headers: {} }, r);
  assert.deepEqual([r.body.capture_mode, r.body.capture_mode_source, r.body.hybrid_wait_min], ['bot', 'user', 2]);
  r = res(); await handler({ method: 'POST', headers: {}, body: { policy: { captureMode: 'robot' } } }, r);
  assert.equal(r.code, 400); assert.equal(r.body.error, 'invalid_capture_mode'); assert.equal(patches.length, 0);
  r = res(); await handler({ method: 'POST', headers: {}, body: { policy: { captureMode: 'extension' } } }, r);
  assert.equal(r.code, 200); assert.equal(state.user.policy.captureMode, 'extension'); assert.equal(state.user.policy.autoJoin, true);
  // Joins a company: the company decides, and an old copy of the whole policy never breaks other saves.
  state.user.org_id = ORG;
  r = res(); await handler({ method: 'GET', headers: {} }, r);
  assert.deepEqual([r.body.capture_mode, r.body.capture_mode_source, r.body.hybrid_wait_min], ['bot', 'org', 3]);
  r = res(); await handler({ method: 'POST', headers: {}, body: { policy: { captureMode: 'robot', autoJoin: false } } }, r);
  assert.equal(r.code, 200);
  assert.equal(state.user.policy.autoJoin, false);
  assert.equal(state.user.policy.captureMode, 'extension', 'the member\'s own value is not changed by the client copy');
});

// ---------- extension + app ----------
test('extension 3.1: banner with countdown, no auto-admit before the first answer or during the countdown', () => {
  const meet = fs.readFileSync(new URL('../extension/meet.js', import.meta.url), 'utf8');
  assert.match(meet, /Hacé clic en el ícono de OctoMeet para grabar\. Si no, /);
  assert.match(meet, /entra el notetaker/);
  assert.match(meet, /Click the OctoMeet icon to record\. Otherwise the notetaker joins in/);
  assert.match(meet, /if \(!presenceKnown \|\| hybridWaiting\(\)\) return;/);
  assert.match(meet, /capture_mode_extension/);
  assert.equal(JSON.parse(fs.readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8')).version, '3.1.0');
  for (const f of ['meet.js', 'bg.js']) assert.doesNotMatch(fs.readFileSync(new URL(`../extension/${f}`, import.meta.url), 'utf8'), /[—]/, f);
});

test('app: capture mode texts exist in English, Spanish and the 18 other languages, without long dashes', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const extra = fs.readFileSync(new URL('../src/i18n-extra.js', import.meta.url), 'utf8');
  const langs = JSON.parse(extra.slice(extra.indexOf('export const EXTRA_LANGS = ') + 27).replace(/;\s*$/, ''));
  const keys = ['captureHead', 'captureDesc', 'captureHybrid', 'captureHybridDesc', 'captureExtension', 'captureExtensionDesc', 'captureBot', 'captureBotDesc', 'captureByCompany', 'captureWait', 'captureSaved', 'recordedByBrowser', 'recordedByBrowserOther', 'recordedByNotetaker'];
  for (const k of keys) assert.equal(app.split(`    ${k}: "`).length - 1, 2, `${k} in EN and ES`);
  assert.equal(Object.keys(langs).length, 18);
  for (const [l, dict] of Object.entries(langs)) for (const k of keys) {
    assert.ok(typeof dict[k] === 'string' && dict[k].length, `${l}.${k}`);
    assert.doesNotMatch(dict[k], /[—–]/, `${l}.${k}`);
    if (k === 'captureHybridDesc') assert.match(dict[k], /\{n\}/, `${l}.${k}`);
    if (k === 'captureByCompany') assert.match(dict[k], /\{mode\}/, `${l}.${k}`);
  }
  assert.match(app, /recordedVia: m\.capture_mode === "inhouse_bot"/);
  assert.match(app, /<CaptureModeCard mode=\{s\.captureMode \|\| "bot"\}/, 'company policy in Administración (default bot)');
});
