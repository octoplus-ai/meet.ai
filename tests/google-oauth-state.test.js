import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createGoogleOAuthState, consumeGoogleOAuthState, clearGoogleOAuthCookie, googleRedirectUri, googleRequestOrigin, GOOGLE_OAUTH_COOKIE } from '../api/lib/google-oauth-state.js';
import { GOOGLE_BASE_SCOPES, GOOGLE_FULL_SCOPES, GOOGLE_INVITE_SCOPES } from '../api/lib/google-scopes.js';
import { accessForEmail } from '../api/lib/access.js';

const canonical = 'meet.octoplusteam.com', legacy = 'meet-ai-three-beige.vercel.app', shareToken = 'a'.repeat(48);
const callbackUri = `https://${canonical}/api/auth/google/callback`;
const env = { GOOGLE_CLIENT_SECRET: 'fixture-secret', SUPABASE_SERVICE_ROLE_KEY: 'fixture-only' };
const response = () => ({ code: 200, headers: {}, setHeader(key, value) { this.headers[key.toLowerCase()] = value; }, writeHead(code, headers) { this.code = code; for (const [key, value] of Object.entries(headers)) this.setHeader(key, value); }, end(body) { this.body = body; } });
const cookieOf = issued => issued.cookie.split(';')[0];
const reqFor = (issued, extra = {}) => ({ method: 'GET', headers: { host: canonical, cookie: cookieOf(issued) }, url: '/api/auth/google/callback?code=fixture-code&state=' + issued.state, ...extra });
const decode = (req, options = {}) => consumeGoogleOAuthState(req, new URL(req.url, 'https://' + canonical).searchParams, { env, ...options });
const rawCookie = object => `${GOOGLE_OAUTH_COOKIE}=${Buffer.from(JSON.stringify(object)).toString('base64url')}`;
const readSource = async name => (await readFile(new URL(`../api/auth/google/${name}.js`, import.meta.url), 'utf8'))
  .replace(/^import .*;\r?\n/gm, '').replace('export default async function handler', 'async function handler');
const startSource = await readSource('start'), callbackSource = await readSource('callback');

function handlers({ providerFailure = false, verified = true, email = 'santiago@octoplusteam.com', access = null } = {}) {
  const calls = [], writes = [];
  const bindings = { URL, URLSearchParams, Date, encodeURIComponent, console: { error() {} }, process: { env },
    createGoogleOAuthState, clearGoogleOAuthCookie, googleRequestOrigin, GOOGLE_BASE_SCOPES, GOOGLE_FULL_SCOPES, GOOGLE_INVITE_SCOPES,
    accessForEmail: access || ((who) => accessForEmail(who, { database: async () => { throw new Error('built-in accounts never query the database'); } })),
    googleRedirectUri,
    consumeGoogleOAuthState: (req, query) => consumeGoogleOAuthState(req, query, { env }),
    randomToken: () => 'fixture-session', shareProofCookie: (token, email) => `om_v_${token}=fixture-proof; Path=/; HttpOnly; Secure; SameSite=Lax`,
    resolveShareToken: async token => ({ email: 'reader@example.invalid', meeting: { id: 'shared-meeting' } }),
    fetch: async (url, options) => {
      calls.push({ url, options });
      if (url === 'https://oauth2.googleapis.com/token') return { json: async () => providerFailure ? { error: 'PRIVATE_PROVIDER_ERROR', access_debug: 'PRIVATE_TOKEN' } : { access_token: 'fixture-access' } };
      if (url === 'https://www.googleapis.com/oauth2/v3/userinfo') return { json: async () => ({ email, email_verified: verified, name: 'Fixture' }) };
      throw new Error('Unexpected provider request');
    },
    sb: async (path, options) => { writes.push({ path, options }); return path.startsWith('app_users?email=') ? [{ id: 'fixture-user' }] : []; },
  };
  const start = vm.createContext({ ...bindings }), callback = vm.createContext({ ...bindings });
  vm.runInContext(startSource, start); vm.runInContext(callbackSource, callback);
  return { calls, writes, start: start.handler, callback: callback.handler };
}

test('all Google modes receive unpredictable browser-bound state with an expiring host-only cookie', () => {
  const seen = new Set();
  for (const context of [{ mode: 'normal' }, { mode: 'addon' }, { mode: 'share', shareToken }]) {
    const issued = createGoogleOAuthState(context);
    assert.match(issued.state, /^[A-Za-z0-9_-]{43}$/); assert.equal(seen.has(issued.state), false); seen.add(issued.state);
    assert.match(issued.cookie, /^__Host-om_google_oauth=/); assert.match(issued.cookie, /Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=600$/);
    assert.doesNotMatch(issued.cookie, /Domain=/); assert.deepEqual(decode(reqFor(issued)), context);
    assert.equal(issued.state.includes(shareToken), false);
  }
});

test('missing, wrong, expired, duplicate and malformed state fail closed before any OAuth exchange', async () => {
  const good = createGoogleOAuthState({ mode: 'normal' }), other = createGoogleOAuthState({ mode: 'addon' });
  const expired = createGoogleOAuthState({ mode: 'normal' }, { now: Date.now() - 10 * 60000 });
  const future = createGoogleOAuthState({ mode: 'normal' }, { now: Date.now() + 60000 });
  const cases = [
    { ...reqFor(good), headers: { host: canonical } },
    { ...reqFor(good), url: '/api/auth/google/callback?code=fixture' },
    { ...reqFor(good), url: '/api/auth/google/callback?state=addon&code=fixture' },
    { ...reqFor(good), url: '/api/auth/google/callback?state=share:' + shareToken + '&code=fixture' },
    { ...reqFor(good), headers: { host: canonical, cookie: cookieOf(other) } }, reqFor(expired), reqFor(future),
    { ...reqFor(good), headers: { host: legacy, cookie: cookieOf(good) } },
    { ...reqFor(good), headers: { host: canonical, cookie: `${cookieOf(good)}; ${cookieOf(good)}` } },
    { ...reqFor(good), headers: { host: canonical, cookie: `${GOOGLE_OAUTH_COOKIE}=malformed` } },
    { ...reqFor(good), url: reqFor(good).url + '&state=' + good.state },
    { ...reqFor(good), url: reqFor(good).url + '&code=second' },
    { ...reqFor(good), url: reqFor(good).url + '&error=denied' },
  ];
  for (const req of cases) {
    const f = handlers(), res = response(); await f.callback(req, res);
    assert.equal(res.headers.location, '/?auth_error=oauth_state_invalid'); assert.equal(f.calls.length, 0); assert.equal(f.writes.length, 0);
    assert.equal(res.headers['set-cookie'], clearGoogleOAuthCookie());
  }
});

test('state context cannot inject return URLs or use unsupported modes', () => {
  const issued = createGoogleOAuthState({ mode: 'normal' });
  const req = reqFor(issued);
  const payload = JSON.parse(Buffer.from(cookieOf(issued).split('=')[1], 'base64url').toString());
  payload.context = { mode: 'redirect', returnTo: 'https://attacker.invalid' }; req.headers.cookie = rawCookie(payload);
  assert.throws(() => decode(req), /invalid_oauth_state/);
  assert.throws(() => createGoogleOAuthState({ mode: 'share', shareToken: '../../invalid' }), /invalid_oauth_state/);
});

test('old Vercel start canonicalizes to the branded host before setting cookies and preserves only recognized flow context', async () => {
  for (const suffix of ['', '?addon=1', '?share=' + shareToken + '&auto=1']) {
    const f = handlers(), first = response();
    await f.start({ method: 'GET', headers: { host: legacy }, url: '/api/auth/google/start' + suffix + (suffix ? '&' : '?') + 'returnTo=https://attacker.invalid' }, first);
    const location = new URL(first.headers.location);
    assert.equal(location.origin, 'https://' + canonical); assert.equal(location.pathname, '/api/auth/google/start');
    assert.equal(location.searchParams.has('returnTo'), false); assert.equal(first.headers['set-cookie'], undefined); assert.equal(f.calls.length, 0);
    const second = response(); await f.start({ method: 'GET', headers: { host: canonical }, url: location.pathname + location.search }, second);
    const google = new URL(second.headers.location); assert.equal(google.origin, 'https://accounts.google.com');
    assert.equal(google.searchParams.get('redirect_uri'), callbackUri);
    const context = decode({ method: 'GET', headers: { host: canonical, cookie: second.headers['set-cookie'].split(';')[0] }, url: '/api/auth/google/callback?state=' + google.searchParams.get('state') });
    assert.equal(context.mode, suffix.includes('share=') ? 'share' : suffix.includes('addon=') ? 'addon' : 'normal');
    if (context.mode === 'share') { assert.equal(google.searchParams.get('scope'), 'openid email profile'); assert.equal(google.searchParams.get('prompt'), 'none'); }
  }
});

test('arbitrary callback configuration and forged request hosts never become redirect destinations', async () => {
  // The callback is fixed in code: environment configuration can never redirect it.
  const saved = process.env.GOOGLE_REDIRECT_URI;
  try {
    for (const uri of ['https://attacker.invalid/api/auth/google/callback', 'https://' + legacy + '/api/auth/google/callback']) {
      process.env.GOOGLE_REDIRECT_URI = uri; assert.equal(googleRedirectUri(), callbackUri);
    }
  } finally { if (saved === undefined) delete process.env.GOOGLE_REDIRECT_URI; else process.env.GOOGLE_REDIRECT_URI = saved; }
  for (const headers of [{ host: 'attacker.invalid' }, { host: canonical, 'x-forwarded-host': 'attacker.invalid' }, { host: 'attacker.invalid', 'x-forwarded-host': canonical }]) {
    const f = handlers(), res = response(); await f.start({ method: 'GET', headers, url: '/api/auth/google/start' }, res);
    assert.equal(res.headers.location, '/?auth_error=oauth_start_failed'); assert.equal(res.headers['set-cookie'], undefined);
  }
});

test('normal and addon callbacks preserve login behavior and consume state alongside the session cookie', async () => {
  for (const mode of ['normal', 'addon']) {
    const issued = createGoogleOAuthState({ mode }), f = handlers(), res = response(); await f.callback(reqFor(issued), res);
    assert.equal(f.calls.length, 2); assert.equal(f.writes.filter(call => call.path === 'sessions').length, 1);
    assert.equal(res.headers['set-cookie'][0], clearGoogleOAuthCookie()); assert.match(res.headers['set-cookie'][1], /^om_session=fixture-session;/);
    if (mode === 'normal') assert.equal(res.headers.location, '/');
    else { assert.match(res.headers['content-type'], /text\/html/); assert.match(res.body, /octomeet-token/); }
    // The browser applied the clear-cookie response: replay must not exchange code.
    const replay = response(); await f.callback({ ...reqFor(issued), headers: { host: canonical } }, replay);
    assert.equal(f.calls.length, 2); assert.equal(replay.headers.location, '/?auth_error=oauth_state_invalid');
  }
});

test('provider errors, denial and failed identity verification never expose payloads or create sessions', async () => {
  const issued = createGoogleOAuthState({ mode: 'normal' });
  for (const options of [{ providerFailure: true }, { verified: false }]) {
    const f = handlers(options), res = response(); await f.callback(reqFor(issued), res);
    assert.equal(res.headers.location, '/?auth_error=oauth_failed'); assert.equal(f.writes.length, 0);
    assert.doesNotMatch(JSON.stringify(res), /PRIVATE_PROVIDER_ERROR|PRIVATE_TOKEN|fixture-secret/);
  }
  const share = createGoogleOAuthState({ mode: 'share', shareToken }), f = handlers(), res = response();
  await f.callback({ ...reqFor(share), url: '/api/auth/google/callback?state=' + share.state + '&error=PRIVATE_PROVIDER_ERROR' }, res);
  assert.equal(res.headers.location, '/?share=' + shareToken + '&gate=1'); assert.equal(f.calls.length, 0); assert.equal(f.writes.length, 0);
});

const startScopes = async (suffix) => {
  const f = handlers(), res = response();
  await f.start({ method: 'GET', headers: { host: canonical }, url: '/api/auth/google/start' + suffix }, res);
  const location = new URL(res.headers.location, 'https://' + canonical);
  return location.origin === 'https://accounts.google.com' ? location.searchParams.get('scope').split(' ') : location.search;
};

test('everyone signs in with the minimum Google scopes; ?perm=full adds calendar.events (gmail.send dropped, SMTP via app password)', async () => {
  const base = await startScopes('');
  assert.deepEqual(base, ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/calendar.readonly']);
  assert.equal(base.some(s => /gmail|meetings\.|calendar\.events/.test(s)), false);
  assert.deepEqual(await startScopes('?addon=1'), base, 'the extension sign-in asks for the same minimum');
  const full = await startScopes('?perm=full');
  assert.deepEqual(full, [...GOOGLE_BASE_SCOPES, 'https://www.googleapis.com/auth/calendar.events']);
  assert.deepEqual(full, [...GOOGLE_FULL_SCOPES]);
  assert.equal(full.some(s => /gmail/.test(s)), false, 'gmail.send is no longer requested (Camino B)');
  for (const bad of ['?perm=admin', '?perm=full&perm=full', '?perm=full&share=' + shareToken]) assert.equal(await startScopes(bad), '?auth_error=oauth_start_failed');
  // The old-host bounce keeps the request for full scopes.
  const f = handlers(), res = response();
  await f.start({ method: 'GET', headers: { host: legacy }, url: '/api/auth/google/start?perm=full' }, res);
  assert.equal(new URL(res.headers.location).searchParams.get('perm'), 'full');
});

test('?perm=invite (modo Read.ai) adds only calendar event writes, incrementally; bad combinations fail closed', async () => {
  const invite = await startScopes('?perm=invite');
  assert.deepEqual(invite, [...GOOGLE_BASE_SCOPES, 'https://www.googleapis.com/auth/calendar.events']);
  assert.deepEqual(invite, [...GOOGLE_INVITE_SCOPES]);
  assert.equal(invite.some(s => /gmail/.test(s)), false, 'no gmail.send');
  const f = handlers(), res = response();
  await f.start({ method: 'GET', headers: { host: canonical }, url: '/api/auth/google/start?perm=invite' }, res);
  const loc = new URL(res.headers.location);
  assert.equal(loc.searchParams.get('include_granted_scopes'), 'true', 'keeps what the account already granted');
  assert.equal(loc.searchParams.get('access_type'), 'offline');
  for (const bad of ['?perm=invite&perm=invite', '?perm=invite&perm=full', '?perm=invite&share=' + shareToken, '?perm=INVITE']) assert.equal(await startScopes(bad), '?auth_error=oauth_start_failed', bad);
  const g = handlers(), bounced = response();
  await g.start({ method: 'GET', headers: { host: legacy }, url: '/api/auth/google/start?perm=invite' }, bounced);
  assert.equal(new URL(bounced.headers.location).searchParams.get('perm'), 'invite', 'the old-host bounce keeps it');
});

test('pilot access: an email without access gets a clear error and no account, session or token is written', async () => {
  const f = handlers({ email: 'stranger@other.example', access: async () => ({ allowed: false, source: null, plan: null }) }), res = response();
  await f.callback(reqFor(createGoogleOAuthState({ mode: 'normal' })), res);
  assert.equal(res.headers.location, '/?auth_error=account_not_allowed');
  assert.equal(f.writes.length, 0);
});

test('pilot access: a tester signs in and a NEW account starts on the plan the admin chose', async () => {
  for (const plan of ['pro', null]) {
    const f = handlers({ email: 'Ana@Client.example', access: async () => ({ allowed: true, source: 'email', plan }) }), res = response();
    await f.callback(reqFor(createGoogleOAuthState({ mode: 'normal' })), res);
    assert.equal(res.headers.location, '/');
    const insert = f.writes.find(w => w.path === 'app_users?on_conflict=email');
    assert.equal(insert.options.prefer, 'resolution=ignore-duplicates', 'an existing account keeps its plan');
    assert.deepEqual([insert.options.body.email, insert.options.body.plan], ['ana@client.example', plan || 'free']);
    assert.equal(f.writes.filter(w => w.path === 'sessions').length, 1);
  }
});

test('pilot access fails closed: a lookup error signs nobody in', async () => {
  const f = handlers({ email: 'ana@client.example', access: async () => { throw new Error('db down'); } }), res = response();
  await f.callback(reqFor(createGoogleOAuthState({ mode: 'normal' })), res);
  assert.equal(res.headers.location, '/?auth_error=oauth_failed');
  assert.equal(f.writes.length, 0);
});
