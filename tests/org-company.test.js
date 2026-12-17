// Company accounts, part 2: one notetaker per meeting per company + the company hour pool.
// Runs the real scheduling, org-meetings, org-usage and plan code against an in-memory Postgres
// (PGlite) with the real migrations. No orchestrator, Google, Gmail or production database is touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { parseMeetingUrl, enabledPlatforms, meetingLimitMinutes } from '../shared/meeting-platform.js';
import { httpsServiceOrigin } from '../api/lib/service-url.js';
import { legacyMediaKey } from '../api/lib/legacy-media.js';
import * as captureMode from '../api/lib/capture-mode.js';

const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const strip = (src) => src.replace(/^import\s[\s\S]*?;\r?\n/gm, '').replace(/\bexport default /g, '').replace(/\bexport (?=(?:async )?function|const)/g, '');

// ---- in-memory Postgres + the small PostgREST subset the code uses ----
async function database() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated;
    create table app_users(id uuid primary key, email text, name text, plan text, notetaker_name text);
    create table meetings(id uuid primary key default gen_random_uuid(), user_id uuid references app_users(id), title text, source text,
      meeting_url text, bot_id text, status text, capture_mode text, start_time timestamptz, end_time timestamptz, stage_info jsonb, error text,
      status_synced_at timestamptz, recording_url text, cover_url text, duration_min integer, participants jsonb, attendees jsonb,
      calendar_event_id text, calendar_title text, share_token text, shares jsonb, link_access text, folder text, folders jsonb,
      created_at timestamptz not null default clock_timestamp());
    create unique index meetings_user_calevent_uniq on meetings(user_id, calendar_event_id) where calendar_event_id is not null;
    create table reports(id uuid primary key default gen_random_uuid(), meeting_id uuid unique references meetings(id), user_id uuid,
      summary text, transcript text, read_score integer, scores jsonb, coaching jsonb, report_version integer, created_at timestamptz not null default now());`);
  await db.exec(read('../migrations/20261202_organizations.sql'));
  await db.exec(read('../migrations/20261203_org_pool_shared_meetings.sql'));
  return db;
}
const ident = (v) => { if (!/^[a-z_][a-z_0-9]*$/.test(v)) throw new Error('unsafe identifier ' + v); return `"${v}"`; };
function postgrest(db, log = []) {
  return async (path, options = {}) => {
    log.push({ path, method: options.method || 'GET' });
    const [table, query] = path.split('?'), params = new URLSearchParams(query), values = [];
    const arg = (v) => { values.push(v); return `$${values.length}`; };
    let fields = '*', order = '', limit = ''; const where = [];
    for (const [name, value] of params) {
      if (name === 'select') { fields = value === '*' ? '*' : value.split(',').map(ident).join(','); continue; }
      if (name === 'order') { const [col, dir] = value.split('.'); order = ` order by ${ident(col)} ${dir === 'desc' ? 'desc' : 'asc'}, "id"`; continue; }
      if (name === 'limit') { limit = ` limit ${Number(value)}`; continue; }
      const col = ident(name); let v = value, neg = false;
      if (v.startsWith('not.')) { neg = true; v = v.slice(4); }
      const dot = v.indexOf('.'), op = v.slice(0, dot), raw = v.slice(dot + 1);
      const ops = { eq: '=', neq: '<>', lt: '<', gt: '>', gte: '>=', lte: '<=' };
      const cond = op === 'is' && raw === 'null' ? `${col} is null`
        : op === 'in' ? `${col}::text in (${raw.slice(1, -1).split(',').map(arg).join(',')})`
        : op === 'ilike' ? `${col} ilike ${arg(raw.replaceAll('*', '%'))}`
        : ops[op] ? `${col} ${ops[op]} ${arg(raw)}` : (() => { throw new Error('unsupported filter ' + value); })();
      where.push(neg ? `not (${cond})` : cond);
    }
    const w = where.length ? ' where ' + where.join(' and ') : '';
    let sql;
    if (options.method === 'PATCH') sql = `update ${ident(table)} set ${Object.entries(options.body).map(([k, v]) => `${ident(k)}=${arg(v)}`).join(',')}${w} returning *`;
    else if (options.method === 'POST') { const e = Object.entries(options.body); sql = `insert into ${ident(table)}(${e.map(([k]) => ident(k)).join(',')}) values(${e.map(([, v]) => arg(v)).join(',')}) returning *`; }
    else if (options.method === 'DELETE') sql = `delete from ${ident(table)}${w} returning *`;
    else sql = `select ${fields} from ${ident(table)}${w}${order}${limit}`;
    const rows = (await db.query(sql, values)).rows;
    return JSON.parse(JSON.stringify(rows)); // timestamps as ISO strings, like PostgREST
  };
}

// ---- fixtures ----
const U = { a: 'aaaaaaaa-0000-4000-8000-000000000001', b: 'aaaaaaaa-0000-4000-8000-000000000002', d: 'aaaaaaaa-0000-4000-8000-000000000004', solo: 'bbbbbbbb-0000-4000-8000-000000000003' };
const URL_MEET = 'https://meet.google.com/abc-defg-hij';
async function world({ pool = null, policy = 'allow', extra = 0, extraMonth = null } = {}) {
  const db = await database();
  const org = (await db.query(`insert into organizations(name, domains, admin_emails, setup_done, bot_name, hours_pool, overage_policy, extra_hours, extra_hours_month)
    values('Acme', '{acme.test}', '{boss@acme.test}', true, 'Acme Notetaker', $1, $2, $3, $4) returning id`, [pool, policy, extra, extraMonth])).rows[0];
  for (const [id, email, orgId] of [[U.a, 'ana@acme.test', org.id], [U.b, 'beto@acme.test', org.id], [U.d, 'dani@acme.test', org.id], [U.solo, 'solo@other.test', null]]) {
    await db.query('insert into app_users(id, email, name, plan, org_id, org_role) values($1, $2, $3, $4, $5, $6)', [id, email, email.split('@')[0], 'business', orgId, orgId ? 'member' : null]);
  }
  const log = [];
  const sb = postgrest(db, log);
  const mail = [];
  const sent = { stops: [], dispatches: [], annotations: [] };
  const env = { BOT_ORCHESTRATOR_URL: 'https://orchestrator.example.test', APP_URL: 'https://app.example.test', BOT_ENABLED_PLATFORMS: 'google_meet', APP_INTERNAL_EMAILS: 'owner@octo.test' };
  // org-meetings and org-usage each get their own context (both declare top-level helpers).
  const orgMeetings = vm.createContext({ sb, console: { error() {} }, Date, parseMeetingUrl });
  vm.runInContext(strip(read('../api/lib/org-meetings.js')), orgMeetings);
  const orgUsage = vm.createContext({ sb, console: { error() {} }, Date, process: { env },
    getBotSender: async () => ({ token: 'fixture', fromAddress: 'bot@octo.test' }),
    sendViaGmail: async (_t, m) => { mail.push(m); return { ok: true }; }, sendMail: async () => ({ ok: false }) });
  vm.runInContext(strip(read('../api/lib/org-usage.js')), orgUsage);
  // Top-level consts are not context properties: expose the ones the tests read.
  Object.assign(orgUsage, vm.runInContext('({ monthKey, prevMonthKey, ORG_POOL_FIELDS })', orgUsage));
  const plan = vm.createContext({ sb, console: { error() {} }, Date, orgPoolState: orgUsage.orgPoolState, effectivePlanForUser: (u) => u.plan });
  vm.runInContext(strip(read('../api/lib/plan.js')), plan);
  let jobs = 0;
  const schedule = vm.createContext({
    sb, Date, URL, AbortSignal, console: { error() {}, warn() {} }, process: { env },
    parseMeetingUrl, enabledPlatforms, meetingLimitMinutes, httpsServiceOrigin, ...captureMode,
    fetch: async (url, init) => { sent.dispatches.push(JSON.parse(init.body)); return { ok: true, status: 201, json: async () => ({ id: `job-${++jobs}`, state: 'queued' }) }; },
    resolveZoomCaptureRoute: async () => ({ mode: 'browser' }), recordingGate: plan.recordingGate,
    annotateEvent: async (...a) => { sent.annotations.push(a); }, stopOrchestratorJob: async (id) => { sent.stops.push(id); },
    applyCalendarTitle: async (m) => m.title, calendarTitleOf: (t) => t,
    listUpcomingEvents: async () => ({ events: [] }), scheduleRtmsMeeting: async () => ({}), expireRtmsIntents: async () => {}, disableRtmsMeeting: async () => ({}),
    findOrgPrimary: orgMeetings.findOrgPrimary, createFollower: orgMeetings.createFollower, convertToFollower: orgMeetings.convertToFollower, handOffFollowers: orgMeetings.handOffFollowers,
    loadBotGuestContext: async () => ({ botAccount: false, enabled: false, granted: false }), ensureBotGuests: async () => ({ invited: 0, failed: 0 }),
  });
  vm.runInContext(strip(read('../api/lib/schedule.js')), schedule);
  const row = async (id) => (await sb(`meetings?id=eq.${id}&select=*`))[0];
  const rowsOf = async (uid) => sb(`meetings?user_id=eq.${uid}&select=*&order=created_at.asc`);
  return { db, sb, log, org, mail, sent, orgMeetings, orgUsage, plan, schedule, row, rowsOf };
}
const inHours = (h) => new Date(Date.now() + h * 3600000).toISOString();
const arm = (w, uid, extra = {}) => w.schedule.scheduleBot(uid, { meetingUrl: URL_MEET, title: 'Weekly', joinAt: extra.joinAt || inHours(2), endAt: extra.endAt || inHours(3), calendarEventId: extra.eventId || 'evt-1', botName: 'Acme Notetaker', calendarTitle: 'Weekly', ...extra.opts });

// ---- one notetaker per meeting per company ----
test('two colleagues in the same meeting get one bot; someone outside the company gets their own', async () => {
  const w = await world();
  const a = await arm(w, U.a);
  assert.equal(a.ok, true); assert.equal(w.sent.dispatches.length, 1);
  const b = await arm(w, U.b);
  assert.equal(b.ok, true); assert.equal(b.shared, true); assert.equal(w.sent.dispatches.length, 1, 'no second bot for a colleague');
  const follower = b.meeting;
  assert.equal(follower.org_primary_id, a.meeting.id); assert.equal(follower.bot_id, null); assert.equal(follower.status, 'scheduled');
  assert.deepEqual(follower.stage_info.orgSource, { meetingId: a.meeting.id, userId: U.a });
  assert.equal(w.sent.annotations.filter(([uid]) => uid === U.b).length, 1, 'the colleague\'s calendar still says the notetaker will join');
  // The colleague's next calendar sweep is a no-op, never a bot.
  const again = await arm(w, U.b);
  assert.equal(again.already, true); assert.equal(w.sent.dispatches.length, 1);
  // Not in the company: own bot as before.
  const solo = await arm(w, U.solo);
  assert.equal(solo.ok, true); assert.equal(solo.shared, undefined); assert.equal(w.sent.dispatches.length, 2);
});

test('a recurring meeting on another day is a different meeting', async () => {
  const w = await world();
  await arm(w, U.a);
  const tomorrow = await arm(w, U.b, { joinAt: inHours(26), endAt: inHours(27), eventId: 'evt-1_tomorrow' });
  assert.equal(tomorrow.shared, undefined); assert.equal(w.sent.dispatches.length, 2);
});

test('the same Zoom, Meet or Teams meeting is recognized when the link text differs', async () => {
  const w = await world();
  const add = async (uid, url, h = 2) => (await w.sb('meetings', { method: 'POST', body: { user_id: uid, title: 'm', source: 'OctoMeet Bot', meeting_url: parseMeetingUrl(url).url, bot_id: 'own_' + uid.slice(-2), status: 'scheduled', capture_mode: 'inhouse_bot', start_time: inHours(h), end_time: inHours(h + 1) } }))[0];
  const find = (url, h = 2) => w.orgMeetings.findOrgPrimary(U.b, parseMeetingUrl(url).url, inHours(h));
  const zoom = await add(U.a, 'https://us02web.zoom.us/j/81234567890?pwd=AbCdEf123');
  assert.equal((await find('https://zoom.us/j/81234567890?pwd=AbCdEf123'))?.id, zoom.id, 'vanity host');
  assert.equal((await find('https://us06web.zoom.us/wc/81234567890/join'))?.id, zoom.id, 'web-client path, no passcode token');
  assert.equal(await find('https://zoom.us/j/81234567891?pwd=AbCdEf123'), null, 'another Zoom meeting');
  const meet = await add(U.d, URL_MEET, 5);
  assert.equal((await find(URL_MEET + '?authuser=1', 5))?.id, meet.id, 'Meet with ?authuser');
  const thread = '19%3ameeting_ZDk1YjY5NjYtYjU3Ni00NzQ1LWE0OTMtZDY1NWY1NjI0ZjBk%40thread.v2';
  const teams = await add(U.a, `https://teams.microsoft.com/l/meetup-join/${thread}/0?context=%7b%22Tid%22%3a%221%22%7d`, 8);
  assert.equal((await find(`https://teams.microsoft.com/l/meetup-join/${thread.replace('%3a', '%3A')}/0`, 8))?.id, teams.id, 'Teams thread id, other encoding and no context');
  const modern = await add(U.d, 'https://teams.microsoft.com/meet/2345678901234?p=Secret1', 11);
  assert.equal((await find('https://teams.microsoft.com/meet/2345678901234?p=Secret1&anon=true', 11))?.id, modern.id, 'Teams modern link');
  assert.equal(await find('https://zoom.us/j/2345678901?pwd=x', 11), null, 'a Zoom number is never a Teams id');
});

test('two colleagues armed at the same moment: the older row keeps the bot', async () => {
  const w = await world();
  // Ana's row was inserted first; Beto's pre-check ran before it existed (one invite reaches both calendars).
  const ana = (await w.sb('meetings', { method: 'POST', body: { user_id: U.a, title: 'Weekly', source: 'OctoMeet Bot', meeting_url: URL_MEET, bot_id: 'own_ana', status: 'scheduled', capture_mode: 'inhouse_bot', start_time: inHours(2), end_time: inHours(3), calendar_event_id: 'evt-1' } }))[0];
  const real = w.orgMeetings.findOrgPrimary;
  let calls = 0;
  w.schedule.findOrgPrimary = async (...args) => (++calls === 1 ? null : real(...args));
  const b = await arm(w, U.b);
  assert.equal(b.shared, true); assert.equal(w.sent.dispatches.length, 0, 'the newer row never dispatches');
  assert.equal((await w.row(b.meeting.id)).org_primary_id, ana.id);
});

test('the pending feed never arms a follower', () => {
  assert.match(read('../api/bot/pending.js'), /capture_mode=eq\.inhouse_bot&org_primary_id=is\.null/);
});

test('live status mirrors to colleagues and the finished report is copied once, with the video', async () => {
  const w = await world();
  const a = (await arm(w, U.a)).meeting, b = (await arm(w, U.b)).meeting;
  const mirrored = await w.orgMeetings.mirrorFollowers(a.id, { status: 'recording', status_synced_at: new Date().toISOString(), recording_url: 'https://example.invalid/x.mp4', ignored: 1 });
  assert.equal(mirrored, 1); assert.equal((await w.row(b.id)).status, 'recording');
  // The bot delivers: primary done + report.
  const env = { R2_ACCOUNT_ID: 'a'.repeat(32), R2_BUCKET: 'octo-rec' };
  const recordingUrl = `https://octo-rec.${'a'.repeat(32)}.r2.cloudflarestorage.com/recordings/${U.a}/${a.id}.mp4`;
  await w.sb(`meetings?id=eq.${a.id}`, { method: 'PATCH', body: { status: 'done', duration_min: 42, participants: ['Ana', 'Beto'], recording_url: recordingUrl, stage_info: { platform: 'google_meet', languageCode: 'es', reportAnalysis: { lease: 'x' } } } });
  await w.sb('reports', { method: 'POST', body: { meeting_id: a.id, user_id: U.a, summary: 'Acordamos el plan.', transcript: '[0:01] Ana: hola', read_score: 81, report_version: 13 } });
  const notes = [];
  assert.equal(await w.orgMeetings.deliverToFollowers(a.id, { annotate: async (m, r) => notes.push([m.id, r.read_score]) }), 1);
  const copy = await w.row(b.id);
  assert.equal(copy.status, 'done'); assert.equal(copy.duration_min, 42); assert.equal(copy.user_id, U.b); assert.equal(copy.title, 'Weekly');
  assert.deepEqual(copy.stage_info.orgSource, { meetingId: a.id, userId: U.a });
  assert.equal(copy.stage_info.reportAnalysis, undefined, 'the primary\'s re-analysis lease never travels');
  const report = (await w.sb(`reports?meeting_id=eq.${b.id}&select=*`))[0];
  assert.equal(report.user_id, U.b); assert.equal(report.summary, 'Acordamos el plan.'); assert.equal(report.read_score, 81);
  assert.deepEqual(notes, [[b.id, 81]]);
  assert.equal(await w.orgMeetings.deliverToFollowers(a.id), 0, 'a retried delivery copies nothing twice');
  // The colleague's copy plays the video the company bot recorded; nothing else resolves.
  assert.equal(legacyMediaKey(copy, 'recording', { env }), `recordings/${U.a}/${a.id}.mp4`);
  assert.equal(legacyMediaKey({ ...copy, stage_info: { platform: 'google_meet' } }, 'recording', { env }), null);
  assert.equal(legacyMediaKey({ ...copy, stage_info: { orgSource: { meetingId: b.id, userId: U.b } } }, 'recording', { env }), null);
});

test('declining hands the bot to a colleague who is still attending', async () => {
  const w = await world();
  const a = (await arm(w, U.a)).meeting, b = (await arm(w, U.b)).meeting, d = (await arm(w, U.d)).meeting;
  w.schedule.listUpcomingEvents = async () => ({ events: [{ id: 'evt-1', title: 'Weekly', meetingUrl: URL_MEET, start: inHours(2), end: inHours(3), selfDeclined: true }], fetchedAt: Date.now() });
  const r = await w.schedule.armUserCalendar(U.a, { botName: 'Acme Notetaker' });
  assert.equal(r.disarmed, 1); assert.deepEqual(w.sent.stops, [a.id]);
  const heir = await w.row(b.id);
  assert.equal(heir.org_primary_id, null); assert.match(heir.bot_id, /^own_/); assert.equal(heir.status, 'scheduled');
  assert.equal(heir.stage_info.orgSource, undefined);
  assert.equal((await w.row(d.id)).org_primary_id, b.id, 'the other colleagues follow the new bot');
});

test('stopping the notetaker from any colleague stops it for everyone', async () => {
  const w = await world();
  const a = (await arm(w, U.a)).meeting, b = (await arm(w, U.b)).meeting, d = (await arm(w, U.d)).meeting;
  const stops = [];
  await w.orgMeetings.stopSharedBot(await w.row(b.id), async (id) => stops.push(id));
  assert.deepEqual(stops, [a.id]);
  assert.equal((await w.row(a.id)).status, 'skipped'); assert.equal((await w.row(b.id)).status, 'skipped'); assert.equal((await w.row(d.id)).status, 'skipped');
});

test('deleting an unfinished primary hands the row and its bot to a colleague', async () => {
  const w = await world();
  const a = (await arm(w, U.a)).meeting, b = (await arm(w, U.b, { eventId: 'evt-b' })).meeting, d = (await arm(w, U.d)).meeting;
  await w.sb(`meetings?id=eq.${a.id}`, { method: 'PATCH', body: { status: 'recording', share_token: 'ana-private-link' } });
  assert.equal(await w.orgMeetings.adoptPrimary(await w.row(a.id)), true);
  const moved = await w.row(a.id);
  assert.equal(moved.user_id, U.b); assert.equal(moved.calendar_event_id, 'evt-b'); assert.equal(moved.share_token, null); assert.equal(moved.status, 'recording');
  assert.deepEqual(moved.stage_info.orgSource, { meetingId: a.id, userId: U.a }, 'the video recorded under Ana stays playable');
  assert.equal(await w.row(b.id), undefined, 'Beto\'s follower row is replaced by the real one');
  assert.equal((await w.row(d.id)).org_primary_id, a.id);
  assert.deepEqual((await w.rowsOf(U.a)).length, 0);
  // Done meetings are never moved: everyone already has their copy.
  await w.sb(`meetings?id=eq.${a.id}`, { method: 'PATCH', body: { status: 'done' } });
  assert.equal(await w.orgMeetings.adoptPrimary(await w.row(a.id)), false);
});

// ---- company hour pool ----
async function recorded(w, uid, minutes, { follower, start } = {}) {
  return (await w.sb('meetings', { method: 'POST', body: { user_id: uid, title: 'm', status: 'done', capture_mode: 'inhouse_bot', meeting_url: URL_MEET, duration_min: minutes, start_time: start || new Date().toISOString(), ...(follower ? { org_primary_id: follower } : {}) } }))[0];
}
const lastMonth = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 15)).toISOString(); };

test('the pool counts each recorded meeting once and only this month', async () => {
  const w = await world({ pool: 10 });
  const p = await recorded(w, U.a, 300);
  await recorded(w, U.b, 300, { follower: p.id });
  await recorded(w, U.d, 500, { start: lastMonth() });
  await recorded(w, U.solo, 999);
  const state = await w.orgUsage.orgPoolState(U.b);
  assert.equal(state.usedMin, 300); assert.equal(state.capMin, 600);
  assert.deepEqual(JSON.parse(JSON.stringify(w.orgUsage.usageSummary(state))), { month: state.key, usedHours: 5, poolHours: 10, pct: 50, overagePolicy: 'allow', meetings: 1 });
  assert.equal(await w.orgUsage.orgPoolState(U.solo), null, 'no company, no pool');
  // Extra hours count only for the month they were bought for.
  assert.equal(w.orgUsage.poolMinutes({ hours_pool: 10, extra_hours: 100, extra_hours_month: w.orgUsage.monthKey() }), 6600);
  assert.equal(w.orgUsage.poolMinutes({ hours_pool: 10, extra_hours: 100, extra_hours_month: '2000-01' }), 600);
});

test('past the pool, "allow" keeps recording and "block" stops new recordings', async () => {
  const w = await world({ pool: 1, policy: 'allow' });
  await recorded(w, U.a, 61);
  const allow = await w.plan.recordingGate(U.b);
  assert.equal(allow.allow, true); assert.equal(allow.pooled, true); assert.equal(allow.capMin, 60);
  await w.db.query("update organizations set overage_policy = 'block'");
  const block = await w.plan.recordingGate(U.b);
  assert.equal(block.allow, false); assert.equal(block.reason, 'company recording pool used up');
  const blocked = await arm(w, U.b);
  assert.equal(blocked.error, 'recording_limit'); assert.equal(w.sent.dispatches.length, 0);
  // Without a pool the per-user plan applies as before.
  const solo = await w.plan.recordingGate(U.solo);
  assert.equal(solo.pooled, undefined); assert.equal(solo.allow, true);
});

test('usage alerts go out once at 80% and once at 100%, to company admins and OctoMeet', async () => {
  const w = await world({ pool: 10 });
  await recorded(w, U.a, 300);
  assert.equal(await w.orgUsage.checkOrgUsageAlerts(U.a), null);
  await recorded(w, U.b, 200);
  assert.equal(await w.orgUsage.checkOrgUsageAlerts(U.a), 80);
  assert.deepEqual(w.mail.map((m) => m.to).sort(), ['boss@acme.test', 'owner@octo.test']);
  assert.match(w.mail[0].subject, /80%/);
  assert.equal(await w.orgUsage.checkOrgUsageAlerts(U.b), null, 'one 80% alert per month');
  await recorded(w, U.d, 200);
  assert.equal(await w.orgUsage.checkOrgUsageAlerts(U.d), 100);
  assert.equal(w.mail.length, 4);
  assert.ok(w.mail.every((m) => !/[–—]/.test(m.subject + m.html + m.text)), 'no long dashes in customer email');
});

test('usage alerts prune old months but keep any non-month key stored next to them', async () => {
  const w = await world({ pool: 10 });
  const drive = { enabled: true, sharedDriveId: '0AFixtureSharedDrive9', shareAttendees: false };
  const old = { '2026-01': 80, '2026-02': 80, '2026-03': 80, '2026-04': 80, '2026-05': 80, '2026-06': 100 };
  await w.db.query('update organizations set usage_alerts = $1', [JSON.stringify({ ...old, driveExport: drive })]);
  await recorded(w, U.a, 500);
  assert.equal(await w.orgUsage.checkOrgUsageAlerts(U.a), 80);
  const alerts = (await w.db.query('select usage_alerts from organizations')).rows[0].usage_alerts;
  assert.deepEqual(alerts.driveExport, drive);
  // Same month rule as before: the last five months already alerted plus this one.
  assert.deepEqual(Object.keys(alerts).filter((k) => /^\d{4}-\d{2}$/.test(k)).sort(), ['2026-02', '2026-03', '2026-04', '2026-05', '2026-06', w.orgUsage.monthKey()].sort());
});

test('the monthly report covers last month once, with the extra blocks to bill', async () => {
  const w = await world({ pool: 10 });
  await recorded(w, U.a, 700, { start: lastMonth() });
  await recorded(w, U.b, 20, { start: lastMonth() });
  const org = (await w.sb(`organizations?id=eq.${w.org.id}&select=${w.orgUsage.ORG_POOL_FIELDS}`))[0];
  const r = await w.orgUsage.sendMonthlyReport(org);
  assert.equal(r.usedHours, 12); assert.equal(r.poolHours, 10); assert.equal(r.blocks, 1); assert.equal(r.sent, 2);
  assert.match(w.mail[0].html, /ana/);
  const again = (await w.sb(`organizations?id=eq.${w.org.id}&select=${w.orgUsage.ORG_POOL_FIELDS}`))[0];
  assert.equal(await w.orgUsage.sendMonthlyReport(again), null);
  assert.equal(w.mail.length, 2);
});
