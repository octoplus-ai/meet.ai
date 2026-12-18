// A Google sign-in without the Calendar box ticked used to look fine while the bot never saw (or joined) a
// meeting. /api/me now reports calendarReady so the app can ask the user to grant it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { GOOGLE_BASE_SCOPES, GOOGLE_FULL_SCOPES, grantsCalendarRead } from '../api/lib/google-scopes.js';

const SUPA = 'https://fixture.supabase.co';
process.env.SUPABASE_URL = SUPA;
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-fixture';
const G = 'https://www.googleapis.com/auth/';
const IDENTITY_ONLY = `${G}userinfo.email openid ${G}userinfo.profile`; // what Google returns when Calendar is unticked

test('grantsCalendarRead: only a scope that can list events counts', () => {
  assert.equal(grantsCalendarRead(IDENTITY_ONLY), false);
  assert.equal(grantsCalendarRead(`${IDENTITY_ONLY} ${G}calendar.readonly`), true);
  assert.equal(grantsCalendarRead(`openid ${G}calendar.events`), true);
  assert.equal(grantsCalendarRead(`openid ${G}calendar`), true);
  assert.equal(grantsCalendarRead(GOOGLE_BASE_SCOPES.join(' ')), true);
  assert.equal(grantsCalendarRead(GOOGLE_FULL_SCOPES.join(' ')), true);
  for (const bad of [null, undefined, '', `${G}calendar.readonlyX`, `${G}calendar.settings.readonly`, `${G}gmail.send`]) assert.equal(grantsCalendarRead(bad), false, String(bad));
});

async function me(tokenRows) {
  const { default: handler } = await import('../api/me.js');
  const saved = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const path = String(url).split('/rest/v1/')[1] || '';
    if (!String(url).startsWith(SUPA)) throw new Error('External requests forbidden: ' + url);
    if (path.startsWith('sessions?')) return Response.json([{ user_id: 'u1' }]);
    if (path.startsWith('app_users?')) return Response.json([{ id: 'u1', email: 'tester@example.com', plan: 'pro', addons: [] }]);
    if (path.startsWith('oauth_tokens?')) return Response.json(tokenRows);
    return Response.json([]);
  };
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  try { await handler({ method: 'GET', headers: { cookie: 'om_session=fixture' } }, res); } finally { globalThis.fetch = saved; }
  return res.body.user;
}

test('/api/me flags a Google grant without Calendar, and no Google grant at all', async () => {
  assert.equal((await me([{ scope: IDENTITY_ONLY }])).calendarReady, false);
  assert.equal((await me([])).calendarReady, false);
  assert.equal((await me([{ scope: GOOGLE_BASE_SCOPES.join(' '), refresh_token: 'r' }])).calendarReady, true);
});

test('/api/me treats a grant Google stopped renewing as disconnected', async () => {
  const scope = GOOGLE_FULL_SCOPES.join(' ');
  const dead = await me([{ scope, refresh_token: null, expiry: '2020-01-01T00:00:00Z' }]);
  assert.equal(dead.calendarReady, false);
  assert.equal(dead.gmailReady, undefined, 'gmailReady is dropped post Camino B');
  const fresh = await me([{ scope, refresh_token: null, expiry: new Date(Date.now() + 600000).toISOString() }]);
  assert.equal(fresh.calendarReady, true);
  assert.equal((await me([{ scope }])).calendarReady, false, 'no refresh token and no expiry is not a live grant');
});

test('admins see a banner while the report mailbox is disconnected', async () => {
  const src = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const banner = /\{user && user\.internal && user\.botMailboxReady === false && \([\s\S]*?\n\s*\)\}/.exec(src);
  assert.ok(banner, 'banner not found');
  assert.match(banner[0], /\/api\/auth\/google\/start\?perm=full/);
  for (const key of ['botMailboxMsg', 'botMailboxCopy', 'botMailboxCopied']) assert.equal(src.match(new RegExp(`\\b${key}: "`, 'g')).length, 2, key + ' in EXTRA en + es');
  const me = await readFile(new URL('../api/me.js', import.meta.url), 'utf8');
  assert.match(me, /if \(user\.internal\) \{\s*[^}]*user\.botMailboxReady =/);
});

test('the app shows the calendar banner to every user, linking to the plain Google sign-in', async () => {
  const src = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const banner = /\{user && user\.calendarReady === false && calendarNudge && \([\s\S]*?\n\s*\)\}/.exec(src);
  assert.ok(banner, 'banner not found');
  assert.doesNotMatch(banner[0], /internal/);
  assert.match(banner[0], /window\.location\.href = "\/api\/auth\/google\/start";/);
  assert.match(banner[0], /tr\("calendarNudgeMsg"\)/);
  for (const key of ['calendarNudgeMsg', 'calendarNudgeCta']) assert.equal(src.match(new RegExp(`\\b${key}: "`, 'g')).length, 2, key + ' in EXTRA en + es');
});
