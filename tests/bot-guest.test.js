// "Modo Read.ai": the notetaker as a calendar guest of the Google Meet meetings a person organizes, so Meet lets it in
// without knocking. Pure decisions first, then the Calendar writes with a fake fetch, then the callers (scheduling,
// cron, settings) with in-memory boundaries. No Google, orchestrator or production database is touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {
  inviteDecision, inviteBotToEvent, ensureBotGuests, loadBotGuestContext, MAX_INVITES_PER_RUN, GUEST_MARK,
} from '../api/lib/bot-guest.js';
import { botGuestEmail, grantsEventWrite, botGuestEnabled, guestFieldsOf } from '../api/lib/calendar-guests.js';
import * as calendarGuests from '../api/lib/calendar-guests.js';
import * as captureMode from '../api/lib/capture-mode.js';
import * as recapPrefs from '../api/lib/recap-prefs.js';
import { externalSharingAllowed } from '../api/lib/org-settings.js';
import { withoutColumn } from '../api/lib/supa.js';
import { parseMeetingUrl, enabledPlatforms, meetingLimitMinutes } from '../shared/meeting-platform.js';
import { httpsServiceOrigin } from '../api/lib/service-url.js';

const NOW = Date.parse('2026-12-16T20:00:00.000Z');
const BOT = 'octomeetnotetaker@gmail.com';
const ME = 'demetrio@getstafi.com';
const URL_MEET = 'https://meet.google.com/abc-defg-hij';
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const inH = (h) => new Date(NOW + h * 3600000).toISOString();
const ev = (over = {}) => ({
  id: 'evt-1', start: inH(2), end: inH(3), status: 'confirmed', meetingUrl: URL_MEET, organizer: ME, selfDeclined: false,
  organizerSelf: true, guests: ['ana@getstafi.com'], hangoutLink: URL_MEET, guestMark: false, ...over,
});
const opts = { userEmail: ME, botEmail: BOT, now: NOW };

// ---------- pure helpers ----------
test('helpers: bot email from env (lowercased), scope check, switch default on', () => {
  assert.equal(botGuestEmail({}), BOT);
  assert.equal(botGuestEmail({ BOT_SENDER_EMAIL: 'Mail@X.test' }), 'mail@x.test');
  assert.equal(botGuestEmail({ BOT_GUEST_EMAIL: ' Guest@X.test ', BOT_SENDER_EMAIL: 'mail@x.test' }), 'guest@x.test');
  assert.equal(grantsEventWrite('openid email https://www.googleapis.com/auth/calendar.readonly'), false);
  assert.equal(grantsEventWrite('openid https://www.googleapis.com/auth/calendar.events'), true);
  assert.equal(grantsEventWrite('https://www.googleapis.com/auth/calendar'), true);
  assert.equal(grantsEventWrite('https://www.googleapis.com/auth/calendar.events.readonly'), false);
  assert.equal(grantsEventWrite(null), false);
  assert.equal(botGuestEnabled(null), true);
  assert.equal(botGuestEnabled({}), true);
  assert.equal(botGuestEnabled({ botGuest: true }), true);
  assert.equal(botGuestEnabled({ botGuest: false }), false);
  const f = guestFieldsOf({ organizer: { self: true }, attendees: [{ email: 'A@X.test' }, {}], hangoutLink: URL_MEET,
    extendedProperties: { private: { [GUEST_MARK]: '1' } } });
  assert.deepEqual(f, { organizerSelf: true, guests: ['a@x.test'], hangoutLink: URL_MEET, guestMark: true });
});

test('inviteDecision: only future Meet events the person organizes, once', () => {
  assert.equal(inviteDecision(ev(), opts), 'invite');
  assert.equal(inviteDecision(ev({ organizerSelf: false }), opts), 'invite', 'organizer email matches the person');
  assert.equal(inviteDecision(null, opts), 'no_event');
  assert.equal(inviteDecision(ev({ status: 'cancelled' }), opts), 'cancelled');
  assert.equal(inviteDecision(ev({ selfDeclined: true }), opts), 'cancelled');
  assert.equal(inviteDecision(ev({ start: inH(-1) }), opts), 'not_future');
  assert.equal(inviteDecision(ev({ start: undefined }), opts), 'not_future');
  assert.equal(inviteDecision(ev({ meetingUrl: 'https://zoom.us/j/123', hangoutLink: null }), opts), 'not_meet');
  assert.equal(inviteDecision(ev({ hangoutLink: null }), opts), 'not_meet', 'a Meet link in the description is not the event\'s own conference');
  assert.equal(inviteDecision(ev({ hangoutLink: 'https://meet.google.com/zzz-zzzz-zzz' }), opts), 'not_meet');
  assert.equal(inviteDecision(ev(), { ...opts, userEmail: BOT }), 'bot_account');
  assert.equal(inviteDecision(ev(), { ...opts, botEmail: '' }), 'bot_account');
  assert.equal(inviteDecision(ev({ organizerSelf: false, organizer: 'someone@else.test' }), opts), 'not_organizer');
  assert.equal(inviteDecision(ev({ guests: ['ana@getstafi.com', BOT] }), opts), 'already_guest');
  assert.equal(inviteDecision(ev({ guestMark: true }), opts), 'already_done', 'removed by the organizer: never added again');
});

// ---------- Calendar writes ----------
function fakeCalendar(event, { patchStatus = 200, getStatus = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
    if ((init.method || 'GET') === 'GET') return { ok: getStatus < 300, status: getStatus, json: async () => event };
    return { ok: patchStatus < 300, status: patchStatus, json: async () => ({}) };
  };
  return { calls, fetchImpl };
}
const gEvent = (over = {}) => ({
  id: 'evt-1', etag: '"3181161784712000"', status: 'confirmed', start: { dateTime: inH(2) }, hangoutLink: URL_MEET,
  organizer: { email: ME, self: true },
  attendees: [{ email: ME, organizer: true, responseStatus: 'accepted' }, { email: 'ana@getstafi.com', responseStatus: 'needsAction', optional: true }],
  extendedProperties: { private: { octomeetBotId: 'm-1' }, shared: { keep: 'yes' } }, ...over,
});

test('inviteBotToEvent: keeps every guest, adds the notetaker, no emails, conditional on the etag', async () => {
  const { calls, fetchImpl } = fakeCalendar(gEvent());
  const r = await inviteBotToEvent('tok', ev(), { ...opts, fetchImpl });
  assert.deepEqual(r, { ok: true });
  assert.equal(calls.length, 2);
  const [get, patch] = calls;
  assert.equal(get.url, 'https://www.googleapis.com/calendar/v3/calendars/primary/events/evt-1');
  assert.equal(get.headers.Authorization, 'Bearer tok');
  assert.equal(patch.method, 'PATCH');
  assert.equal(patch.url, 'https://www.googleapis.com/calendar/v3/calendars/primary/events/evt-1?sendUpdates=none');
  assert.equal(patch.headers['If-Match'], '"3181161784712000"');
  assert.deepEqual(patch.body.attendees, [...gEvent().attendees, { email: BOT }], 'existing guests untouched (response, optional)');
  assert.deepEqual(patch.body.extendedProperties, { private: { octomeetBotId: 'm-1', [GUEST_MARK]: '1' } }, 'other private keys kept; shared not sent');
  assert.deepEqual(Object.keys(patch.body).sort(), ['attendees', 'extendedProperties']);
});

test('inviteBotToEvent: re-checks the fresh copy and skips a concurrent edit', async () => {
  let c = fakeCalendar(gEvent(), { patchStatus: 412 });
  assert.deepEqual(await inviteBotToEvent('tok', ev(), { ...opts, fetchImpl: c.fetchImpl }), { ok: false, reason: 'changed' });
  for (const [fresh, reason] of [
    [gEvent({ attendees: [{ email: ME }, { email: 'OctoMeetNotetaker@gmail.com' }] }), 'already_guest'],
    [gEvent({ organizer: { email: 'other@x.test' } }), 'not_organizer'],
    [gEvent({ status: 'cancelled' }), 'cancelled'],
    [gEvent({ start: { dateTime: inH(-0.1) } }), 'not_future'],
    [gEvent({ hangoutLink: undefined }), 'not_meet'],
    [gEvent({ extendedProperties: { private: { [GUEST_MARK]: '1' } } }), 'already_done'],
    [gEvent({ etag: undefined }), 'no_etag'],
  ]) {
    c = fakeCalendar(fresh);
    assert.deepEqual(await inviteBotToEvent('tok', ev(), { ...opts, fetchImpl: c.fetchImpl }), { ok: false, reason }, reason);
    assert.equal(c.calls.filter((x) => x.method === 'PATCH').length, 0, `${reason}: nothing written`);
  }
  c = fakeCalendar(gEvent(), { getStatus: 404 });
  assert.deepEqual(await inviteBotToEvent('tok', ev(), { ...opts, fetchImpl: c.fetchImpl }), { ok: false, reason: 'get_404' });
  c = fakeCalendar(gEvent(), { patchStatus: 403 });
  assert.deepEqual(await inviteBotToEvent('tok', ev(), { ...opts, fetchImpl: c.fetchImpl }), { ok: false, reason: 'patch_403' });
});

test('ensureBotGuests: only with the grant and the switch on, capped, and it never throws', async () => {
  const ctx = { botAccount: false, botEmail: BOT, email: ME, enabled: true, granted: true };
  const quiet = () => {};
  const many = Array.from({ length: 14 }, (_, i) => ev({ id: `e${i}` }));
  let tokens = 0;
  const getToken = async () => { tokens++; return 'tok'; };
  let c = fakeCalendar(gEvent());
  let r = await ensureBotGuests('u1', many, ctx, { getToken, fetchImpl: c.fetchImpl, now: NOW, log: quiet });
  assert.deepEqual(r, { invited: MAX_INVITES_PER_RUN, failed: 0 });
  assert.equal(c.calls.filter((x) => x.method === 'PATCH').length, MAX_INVITES_PER_RUN);

  for (const off of [{ granted: false }, { enabled: false }, { botAccount: true }]) {
    c = fakeCalendar(gEvent()); tokens = 0;
    r = await ensureBotGuests('u1', many, { ...ctx, ...off }, { getToken, fetchImpl: c.fetchImpl, now: NOW, log: quiet });
    assert.deepEqual(r, { invited: 0, failed: 0 }, JSON.stringify(off));
    assert.equal(c.calls.length + tokens, 0, `${JSON.stringify(off)}: no token, no Calendar call`);
  }
  // Nothing qualifies (organized by others, past, already invited): no token is even requested.
  tokens = 0;
  r = await ensureBotGuests('u1', [ev({ organizerSelf: false, organizer: 'x@y.test' }), ev({ start: inH(-1) }), ev({ guests: [BOT] })], ctx,
    { getToken, fetchImpl: c.fetchImpl, now: NOW, log: quiet });
  assert.deepEqual(r, { invited: 0, failed: 0 }); assert.equal(tokens, 0);

  const logs = [];
  r = await ensureBotGuests('u1', many, ctx, { getToken: async () => { throw new Error('refresh failed tok=SECRET'); }, now: NOW, log: (...a) => logs.push(a.join(' ')) });
  assert.deepEqual(r, { invited: 0, failed: 0 });
  assert.ok(logs.every((l) => !l.includes('SECRET')), 'errors are logged without their message');
  r = await ensureBotGuests('u1', many.slice(0, 3), ctx, { getToken, fetchImpl: async () => { throw new TypeError('fetch failed'); }, now: NOW, log: quiet });
  assert.deepEqual(r, { invited: 0, failed: 3 });
  // No write access: the round stops at the first 403.
  c = fakeCalendar(gEvent(), { patchStatus: 403 });
  r = await ensureBotGuests('u1', many, ctx, { getToken, fetchImpl: c.fetchImpl, now: NOW, log: quiet });
  assert.deepEqual(r, { invited: 0, failed: 1 });
  assert.equal(await ensureBotGuests('u1', null, null, { log: quiet }).then((x) => x.invited), 0);
});

test('loadBotGuestContext: detects the notetaker account, reads the grant, fails closed', async () => {
  const db = (user, scope) => async (q) => (q.startsWith('app_users?') ? (user ? [user] : []) : q.startsWith('oauth_tokens?') ? [{ scope }] : []);
  const env = {};
  assert.deepEqual(await loadBotGuestContext('b', { database: db({ email: 'OctoMeetNotetaker@gmail.com' }), env }), { botAccount: true, botEmail: BOT });
  let r = await loadBotGuestContext('u', { database: db({ email: ME, policy: {} }, 'openid https://www.googleapis.com/auth/calendar.events'), env });
  assert.deepEqual(r, { botAccount: false, botEmail: BOT, email: ME, enabled: true, granted: true });
  r = await loadBotGuestContext('u', { database: db({ email: ME, policy: {} }, 'openid https://www.googleapis.com/auth/calendar.readonly'), env });
  assert.equal(r.granted, false);
  r = await loadBotGuestContext('u', { database: db({ email: ME, policy: { botGuest: false } }, 'https://www.googleapis.com/auth/calendar.events'), env });
  assert.deepEqual([r.enabled, r.granted], [false, false]);
  r = await loadBotGuestContext('u', { database: async () => { throw new Error('db down'); }, env });
  assert.deepEqual([r.botAccount, r.enabled, r.granted], [false, false, false]);
  r = await loadBotGuestContext('u', { database: db({ email: 'x@y.test' }), env: { BOT_GUEST_EMAIL: 'x@y.test' } });
  assert.equal(r.botAccount, true, 'the configured notetaker email decides');
});

// ---------- callers ----------
const strip = (src) => src.replace(/^import\s[\s\S]*?;\r?\n/gm, '').replace(/\bexport default /g, '').replace(/\bexport (?=(?:async )?function|const)/g, '');
function loadSchedule({ guest, events = [], ensure }) {
  const seen = { listed: 0, ensure: [] };
  const ctx = vm.createContext({
    sb: async () => [], Date, URL, AbortSignal, console: { error() {}, warn() {} }, process: { env: {} },
    parseMeetingUrl, enabledPlatforms, meetingLimitMinutes, httpsServiceOrigin, ...captureMode,
    loadCaptureModes: async (_sb, ids) => Object.fromEntries(ids.map((id) => [id, 'bot'])),
    fetch: async () => { throw new Error('no orchestrator in this test'); },
    resolveZoomCaptureRoute: async () => ({ mode: 'browser' }), recordingGate: async () => ({ ok: true }),
    annotateEvent: async () => {}, stopOrchestratorJob: async () => {}, applyCalendarTitle: async (m) => m.title, calendarTitleOf: (t) => t,
    listUpcomingEvents: async () => { seen.listed++; return { events, fetchedAt: NOW }; },
    scheduleRtmsMeeting: async () => ({}), expireRtmsIntents: async () => {}, disableRtmsMeeting: async () => ({}),
    findOrgPrimary: async () => null, createFollower: async () => null, convertToFollower: async () => null, handOffFollowers: async () => null,
    loadBotGuestContext: async () => guest,
    ensureBotGuests: async (...a) => { seen.ensure.push(a); return ensure ? ensure(...a) : { invited: 0, failed: 0 }; },
  });
  vm.runInContext(strip(read('../api/lib/schedule.js')), ctx);
  return { ctx, seen };
}

test('armUserCalendar: the notetaker account never arms its own calendar', async () => {
  const { ctx, seen } = loadSchedule({ guest: { botAccount: true, botEmail: BOT }, events: [ev()] });
  const r = await ctx.armUserCalendar('bot-user', { botName: 'OctoMeet AI' });
  assert.equal(r.botAccount, true);
  assert.equal(r.armed, 0);
  assert.equal(seen.listed, 0, 'its calendar is not even read');
  assert.equal(seen.ensure.length, 0);
});

test('armUserCalendar: invites after arming, with the person\'s context, and reports the count', async () => {
  const guest = { botAccount: false, botEmail: BOT, email: ME, enabled: true, granted: true };
  const events = [ev({ meetingUrl: null, id: 'no-link' })]; // skipped by the arming loop, so no orchestrator call
  const { ctx, seen } = loadSchedule({ guest, events, ensure: async () => ({ invited: 1, failed: 0 }) });
  const r = await ctx.armUserCalendar('u1', { botName: 'OctoMeet AI' });
  assert.equal(seen.ensure.length, 1);
  const [uid, evs, g] = seen.ensure[0];
  assert.equal(uid, 'u1'); assert.equal(evs, events); assert.equal(g, guest);
  assert.equal(r.botGuestInvited, 1);
  assert.equal(r.skipped, 1);
});

test('cron: the notetaker account gets no calendar push channel either', () => {
  const src = read('../api/cron/auto-join.js');
  const guard = src.indexOf('if (r.botAccount)');
  assert.ok(guard > 0, 'guard present');
  assert.ok(guard < src.indexOf('ensureWatch(u.id)'), 'guard runs before the push channel');
});

function loadSettings(sb) {
  const source = read('../api/settings.js').replace(/^import .*;\r?\n/gm, '').replace('export default async function handler', 'async function handler');
  const ctx = vm.createContext({ ...recapPrefs, externalSharingAllowed, withoutColumn, ...captureMode, ...calendarGuests, process: { env: {} }, parseCookies: () => ({ om_session: 'fixture' }), sb });
  vm.runInContext(source, ctx);
  return ctx.handler;
}
const res = () => ({ code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = JSON.parse(JSON.stringify(b)); } });

test('settings: reports the guest switch and grant; rejects a non-boolean switch', async () => {
  const state = { user: { id: 'u1', org_id: null, policy: {} }, scope: 'openid https://www.googleapis.com/auth/calendar.readonly' };
  const patches = [];
  const sb = async (q, r = {}) => {
    if (q.startsWith('sessions?')) return [{ user_id: 'u1' }];
    if (r.method === 'PATCH') { patches.push(r.body); Object.assign(state.user, r.body); return []; }
    if (q.startsWith('oauth_tokens?')) return [{ scope: state.scope }];
    if (q.startsWith('app_users?')) return [state.user];
    return [];
  };
  const handler = loadSettings(sb);
  let r = res(); await handler({ method: 'GET', headers: {} }, r);
  assert.deepEqual(r.body.bot_guest, { granted: false, enabled: true, email: BOT });
  state.scope += ' https://www.googleapis.com/auth/calendar.events';
  r = res(); await handler({ method: 'GET', headers: {} }, r);
  assert.deepEqual(r.body.bot_guest, { granted: true, enabled: true, email: BOT });
  r = res(); await handler({ method: 'POST', headers: {}, body: { policy: { botGuest: 'no' } } }, r);
  assert.equal(r.code, 400); assert.equal(r.body.error, 'invalid_bot_guest'); assert.equal(patches.length, 0);
  r = res(); await handler({ method: 'POST', headers: {}, body: { policy: { botGuest: false } } }, r);
  assert.equal(r.code, 200); assert.equal(state.user.policy.botGuest, false);
  r = res(); await handler({ method: 'GET', headers: {} }, r);
  assert.deepEqual(r.body.bot_guest, { granted: true, enabled: false, email: BOT });
});

test('app: one-time card asks for the incremental grant; the switch lives in Meeting Policy', () => {
  const app = read('../src/App.jsx');
  assert.match(app, /const BOTGUEST_GRANT_URL = "\/api\/auth\/google\/start\?perm=invite";/);
  assert.match(app, /function BotGuestCard\(\)/);
  assert.match(app, /g\.granted \|\| !g\.enabled \|\| st\.capture_mode === "extension"/);
  assert.match(app, /\{fType !== "failed" && <BotGuestCard \/>\}/);
  assert.match(app, /tr\("botGuestSwitch"\)/);
  assert.match(app, /permití que OctoMeet lo agregue como invitado a las reuniones que organizás/);
  for (const k of ['botGuestCard', 'botGuestAllow', 'botGuestLater', 'botGuestSwitch', 'botGuestDesc', 'botGuestNeedsGrant']) {
    assert.equal((app.match(new RegExp(`^\\s+${k}: "`, 'gm')) || []).length, 2, `${k} in EN and ES`);
  }
  assert.doesNotMatch(app.match(/botGuest\w+: "[^"]*"/g).join('\n'), /[—–]/, 'no long dashes');
});

test('i18n: the 18 extra languages have the guest strings, with {email}, and no long dashes', async () => {
  const { EXTRA_LANGS } = await import('../src/i18n-extra.js');
  assert.equal(Object.keys(EXTRA_LANGS).length, 18);
  for (const [lang, t] of Object.entries(EXTRA_LANGS)) {
    for (const k of ['botGuestCard', 'botGuestAllow', 'botGuestLater', 'botGuestSwitch', 'botGuestDesc', 'botGuestNeedsGrant']) {
      assert.ok(typeof t[k] === 'string' && t[k].length > 0, `${lang}.${k}`);
      assert.doesNotMatch(t[k], /[—–]/, `${lang}.${k}`);
    }
    assert.ok(t.botGuestDesc.includes('{email}'), `${lang}.botGuestDesc`);
  }
});
