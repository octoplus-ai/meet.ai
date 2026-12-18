// Link access levels for the meeting link (api/lib/link-access.js, api/lib/share.js meetingLinkGrant).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

Object.assign(process.env, { SUPABASE_URL: 'https://link-db.invalid', SUPABASE_SERVICE_ROLE_KEY: 'fixture-only',
  ZOOM_TOKEN_ENCRYPTION_KEY: '', BOT_INGEST_SECRET: 'link-proof-secret-fixture-only-32bytes!' });
const { linkLevel, linkCompany, inLinkCompany, isPublicMailDomain, LINK_LEVELS } = await import('../api/lib/link-access.js');
const { linkProof, linkProofEmail, shareProof, validShareProof } = await import('../api/lib/share-proof.js');
const { authorizedShare, meetingLinkGrant } = await import('../api/lib/share.js');

const ORG = '33333333-3333-4333-8333-333333333333', OTHER_ORG = '44444444-4444-4444-8444-444444444444';
const OWNER = '22222222-2222-4222-8222-222222222222', MEETING = '11111111-1111-4111-8111-111111111111';
const LINK = 'l'.repeat(40), PERSONAL = 'p'.repeat(40);

function world({ level = 'restricted', ownerOrg = ORG, ownerEmail = 'owner@acme.test', settings = {}, users = [], shares = [], sessions = {} } = {}) {
  const owner = { id: OWNER, email: ownerEmail, name: 'Owner', org_id: ownerOrg, org_role: 'member' };
  const all = [owner, ...users];
  const org = { id: ORG, name: 'Acme', domains: ['acme.test'], admin_emails: [], settings };
  const meeting = { id: MEETING, user_id: OWNER, status: 'done', share_token: LINK, link_access: level, shares, stage_info: {}, reports: [] };
  const database = async (path) => {
    const [table, query] = path.split('?'), q = new URLSearchParams(query);
    const eq = (k) => q.get(k)?.replace(/^eq\./, '');
    if (table === 'meetings') return eq('share_token') === meeting.share_token && (!q.has('id') || eq('id') === meeting.id) ? [meeting] : [];
    if (table === 'app_users') return all.filter(u => (!q.has('id') || u.id === eq('id')) && (!q.has('email') || u.email === eq('email')));
    if (table === 'organizations') return eq('id') === ORG ? [org] : [];
    if (table === 'sessions') return sessions[eq('token')] ? [{ user_id: sessions[eq('token')] }] : [];
    throw new Error(`unexpected table ${table}`);
  };
  return { database, meeting, org, owner };
}
const req = (cookies = {}) => ({ headers: { cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ') } });
const signedIn = (email) => req({ [`om_l_${LINK}`]: linkProof(LINK, email) });
const open = async (w, r) => meetingLinkGrant(r, LINK, { database: w.database });

test('link level: the three values, a legacy null with a token and anything else read restricted', () => {
  assert.deepEqual(LINK_LEVELS, ['restricted', 'org', 'public']);
  for (const value of LINK_LEVELS) assert.equal(linkLevel({ link_access: value, share_token: LINK }), value);
  assert.equal(linkLevel({ link_access: null, share_token: LINK }), 'restricted');
  assert.equal(linkLevel({ share_token: LINK }), 'restricted');
  assert.equal(linkLevel({ link_access: null, share_token: null }), 'restricted');
  assert.equal(linkLevel({ link_access: 'everyone', share_token: LINK }), 'restricted');
  assert.equal(linkLevel(null), 'restricted');
});

test('company for the org level: the company, else the owner work domain, never a public mail domain', () => {
  const org = { id: ORG, name: 'Acme', domains: ['acme.test'] };
  assert.deepEqual(linkCompany({ org_id: ORG, email: 'a@acme.test' }, org), { name: 'Acme', orgId: ORG, domains: ['acme.test'] });
  assert.deepEqual(linkCompany({ org_id: null, email: 'solo@studio.test' }, null), { name: 'studio.test', orgId: null, domains: ['studio.test'] });
  for (const email of ['me@gmail.com', 'me@outlook.com', 'me@hotmail.es', 'me@proton.me', 'broken']) assert.equal(linkCompany({ org_id: null, email }, null), null, email);
  assert.equal(linkCompany({ org_id: ORG, email: 'a@acme.test' }, null), null, 'company not loaded: never guess');
  for (const domain of ['gmail.com', 'yahoo.com.ar', 'icloud.com', '']) assert.equal(isPublicMailDomain(domain), true, domain);
  assert.equal(isPublicMailDomain('acme.test'), false);
  const company = linkCompany({ org_id: ORG, email: 'a@acme.test' }, org);
  assert.equal(inLinkCompany(company, org, { email: 'x@acme.test', user: null }), true);
  assert.equal(inLinkCompany(company, org, { email: 'x@acme.test', user: { org_id: OTHER_ORG } }), false, 'a seat elsewhere wins over the domain');
  assert.equal(inLinkCompany(company, org, { email: 'admin@gmail.com', user: { org_id: ORG } }), true, 'members by seat, any address');
  assert.equal(inLinkCompany(company, { ...org, settings: { removed: ['gone@acme.test'] } }, { email: 'gone@acme.test', user: null }), false);
  assert.equal(inLinkCompany(company, org, { email: 'x@other.test', user: null }), false);
});

test('link proof carries the verified email for one link, expires, and is never a per-person proof', () => {
  const now = Date.now(), proof = linkProof(LINK, 'Reader@Acme.test', { now });
  assert.equal(linkProofEmail(proof, LINK, { now }), 'reader@acme.test');
  assert.equal(linkProofEmail(proof, PERSONAL, { now }), null);
  assert.equal(linkProofEmail(proof, LINK, { now: now + 86401000 }), null);
  const [v, exp, who, mac] = proof.split('.');
  assert.equal(linkProofEmail([v, exp, Buffer.from('boss@acme.test').toString('base64url'), mac].join('.'), LINK, { now }), null, 'email swapped');
  assert.equal(linkProofEmail(proof.slice(0, -3) + 'abc', LINK, { now }), null);
  for (const bad of ['', '1', 'l1.x.y.z', undefined]) assert.equal(linkProofEmail(bad, LINK), null);
  assert.equal(validShareProof(proof, LINK, 'reader@acme.test'), false);
  assert.equal(linkProofEmail(shareProof(LINK, 'reader@acme.test'), LINK), null);
});

test('restricted: only the owner, company admins, team readers and people it was shared with, after signing in', async () => {
  const w = world({ shares: [{ token: PERSONAL, email: 'guest@partner.test', role: 'Viewer' }, { token: 'r'.repeat(40), email: 'old@partner.test', role: 'Viewer', revoked: true }],
    users: [{ id: '55555555-5555-4555-8555-555555555555', email: 'boss@acme.test', org_id: ORG, org_role: 'admin' },
      { id: '66666666-6666-4666-8666-666666666666', email: 'peer@acme.test', org_id: ORG, org_role: 'member' }],
    sessions: { owner: OWNER } });
  const anonymous = await open(w, req());
  assert.equal(anonymous.grant, null);
  assert.equal(anonymous.level, 'restricted');
  assert.equal(anonymous.signedInAs, null);
  assert.equal((await open(w, req({ om_session: 'owner' }))).grant.email, 'owner@acme.test');
  assert.equal((await open(w, signedIn('boss@acme.test'))).grant.email, 'boss@acme.test');
  assert.equal((await open(w, signedIn('guest@partner.test'))).grant.email, 'guest@partner.test');
  for (const email of ['peer@acme.test', 'old@partner.test', 'stranger@partner.test']) {
    const result = await open(w, signedIn(email));
    assert.equal(result.grant, null, email);
    assert.equal(result.signedInAs, email);
  }
  // A proof for another link proves nothing here.
  assert.equal((await open(w, req({ [`om_l_${LINK}`]: linkProof(PERSONAL, 'guest@partner.test') }))).grant, null);
  // Company turned off sharing outside it: an outside email grant stops working.
  w.org.settings = { externalSharing: false };
  assert.equal((await open(w, signedIn('guest@partner.test'))).grant, null);
  assert.equal((await open(w, signedIn('boss@acme.test'))).grant.email, 'boss@acme.test');
});

test('org: anyone from the owner company after signing in, never outsiders, other companies or removed people', async () => {
  const w = world({ level: 'org', settings: { removed: ['gone@acme.test'] },
    users: [{ id: '77777777-7777-4777-8777-777777777777', email: 'admin@gmail.com', org_id: ORG, org_role: 'member' },
      { id: '88888888-8888-4888-8888-888888888888', email: 'moved@acme.test', org_id: OTHER_ORG, org_role: 'member' }] });
  for (const email of ['new.hire@acme.test', 'admin@gmail.com']) assert.equal((await open(w, signedIn(email))).grant?.email, email, email);
  for (const email of ['gone@acme.test', 'moved@acme.test', 'someone@gmail.com', 'x@partner.test']) {
    const result = await open(w, signedIn(email));
    assert.equal(result.grant, null, email);
    assert.equal(result.company, 'Acme');
  }
  assert.equal((await open(w, req())).grant, null);
  // Owner without a company: their own work domain; with a public mail address, only the restricted rules.
  const solo = world({ level: 'org', ownerOrg: null, ownerEmail: 'owner@studio.test' });
  assert.equal((await open(solo, signedIn('pal@studio.test'))).grant.email, 'pal@studio.test');
  assert.equal((await open(solo, signedIn('pal@gmail.com'))).grant, null);
  const webmail = world({ level: 'org', ownerOrg: null, ownerEmail: 'owner@gmail.com' });
  assert.equal((await open(webmail, signedIn('friend@gmail.com'))).grant, null, 'gmail is never a company');
});

test('public: anyone; when the company forbids sharing outside it, the link works as restricted', async () => {
  const w = world({ level: 'public', shares: [{ token: PERSONAL, email: 'guest@acme.test', role: 'Viewer' }] });
  assert.deepEqual((await open(w, req())).grant, { meeting: w.meeting, role: 'Viewer', email: null });
  w.org.settings = { externalSharing: false };
  const blocked = await open(w, req());
  assert.equal(blocked.grant, null);
  assert.equal(blocked.level, 'restricted');
  assert.equal((await open(w, signedIn('guest@acme.test'))).grant.email, 'guest@acme.test');
});

test('public: when allowPublicLinks is off, an existing public link degrades to restricted even if external sharing is still on', async () => {
  const w = world({ level: 'public', shares: [{ token: PERSONAL, email: 'guest@acme.test', role: 'Viewer' }] });
  assert.deepEqual((await open(w, req())).grant, { meeting: w.meeting, role: 'Viewer', email: null });
  w.org.settings = { allowPublicLinks: false };
  const blocked = await open(w, req());
  assert.equal(blocked.grant, null);
  assert.equal(blocked.level, 'restricted');
  // Named shares and signed-in colleagues still work: this toggle only kills anonymous "anyone with the link" access.
  assert.equal((await open(w, signedIn('guest@acme.test'))).grant.email, 'guest@acme.test');
});

test('authorizedShare uses the same levels for media and AI readers; Editor never comes from the meeting link', async () => {
  const w = world({ shares: [{ token: PERSONAL, email: 'guest@partner.test', role: 'Editor' }] });
  const noPersonal = async () => null;
  assert.equal(await authorizedShare(req(), LINK, { database: w.database, resolveShare: noPersonal }), null);
  assert.equal((await authorizedShare(signedIn('guest@partner.test'), LINK, { database: w.database, resolveShare: noPersonal })).role, 'Viewer');
  assert.equal(await authorizedShare(signedIn('guest@partner.test'), LINK, { database: w.database, resolveShare: noPersonal, minRole: 'Editor' }), null);
  assert.equal(await authorizedShare(signedIn('guest@partner.test'), LINK, { database: w.database, resolveShare: noPersonal, meetingId: '99999999-9999-4999-8999-999999999999' }), null);
  assert.equal(await authorizedShare(signedIn('guest@partner.test'), LINK, { database: w.database, resolveShare: noPersonal, allowPublic: false }), null);
  w.meeting.stage_info = { deletion: { at: 'now' } };
  assert.equal(await authorizedShare(signedIn('guest@partner.test'), LINK, { database: w.database, resolveShare: noPersonal }), null);
});

test('backfill migration: legacy links become restricted, idempotent, and only the three levels are allowed', () => {
  const sql = readFileSync(new URL('../migrations/20261216_link_access_backfill.sql', import.meta.url), 'utf8');
  assert.match(sql, /update public\.meetings\s+set link_access = 'restricted'\s+where share_token is not null\s+and link_access is null;/);
  assert.match(sql, /drop constraint if exists meetings_link_access_values/);
  assert.match(sql, /check \(link_access is null or link_access in \('restricted', 'org', 'public'\)\)/);
  assert.doesNotMatch(sql, /—/);
});

test('backfill migration runs twice on Postgres: legacy links restricted, set levels kept, bad values refused', async () => {
  const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(`create table public.meetings(id int primary key, share_token text, link_access text);
    insert into public.meetings values (1, 'tok1', null), (2, null, null), (3, 'tok3', 'restricted'), (4, 'tok4', 'public');`);
  const sql = readFileSync(new URL('../migrations/20261216_link_access_backfill.sql', import.meta.url), 'utf8');
  await db.exec(sql);
  await db.exec(sql);
  const rows = (await db.query('select id, link_access from public.meetings order by id')).rows;
  assert.deepEqual(rows.map(r => r.link_access), ['restricted', null, 'restricted', 'public']);
  await db.query(`update public.meetings set link_access = 'org' where id = 3`);
  await assert.rejects(db.query(`update public.meetings set link_access = 'everyone' where id = 3`), /meetings_link_access_values/);
  await db.close();
});
