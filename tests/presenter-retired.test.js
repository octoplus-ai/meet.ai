import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as recapPrefs from '../api/lib/recap-prefs.js';
import { externalSharingAllowed } from '../api/lib/org-settings.js';
import { withoutColumn } from '../api/lib/supa.js';
import * as captureMode from '../api/lib/capture-mode.js';
import * as calendarGuests from '../api/lib/calendar-guests.js';
const settingsGlobals = { ...recapPrefs, externalSharingAllowed, withoutColumn, ...captureMode, ...calendarGuests, process: { env: {} } };

function loadHandler(path, globals = {}) {
  const source = fs.readFileSync(new URL(path, import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace('export default async function handler', 'async function handler');
  const context = vm.createContext({ ...globals });
  vm.runInContext(source, context);
  return context.handler;
}
const response = () => ({ code: 200, setHeader() {}, status(code) { this.code = code; return this; }, json(body) { this.body = JSON.parse(JSON.stringify(body)); } });

test('legacy worker config is always off and never reads saved preferences', async () => {
  const handler = loadHandler('../api/bot/config.js', { process: { env: { BOT_INGEST_SECRET: 'test-only' } } });
  for (const headers of [{ authorization: 'Bearer test-only' }, { 'x-bot-ingest-secret': 'test-only' }]) {
    const res = response();
    await handler({ method: 'GET', headers, query: { meetingId: 'fixture', pipDuringShare: true } }, res);
    assert.equal(res.code, 200);
    assert.deepEqual(res.body, { pipDuringShare: false, pipCorner: 'br' });
  }
});

test('legacy worker config still requires authentication and meeting id', async () => {
  const handler = loadHandler('../api/bot/config.js', { process: { env: { BOT_INGEST_SECRET: 'test-only' } } });
  for (const [headers, query, code] of [[{}, { meetingId: 'fixture' }, 401], [{ authorization: 'Bearer test-only' }, {}, 400]]) {
    const res = response();
    await handler({ method: 'GET', headers, query }, res);
    assert.equal(res.code, code);
  }
});

test('config error fallback cannot turn capture back on', async () => {
  const handler = loadHandler('../api/bot/config.js', { process: { env: { BOT_INGEST_SECRET: 'test-only' } } });
  const res = response();
  await handler({ get headers() { throw new Error('synthetic failure'); } }, res);
  assert.equal(res.body.pipDuringShare, false);
});

test('settings hide retired preferences and ignore attempts to re-enable them', async () => {
  const writes = [];
  const saved = { autoRecap: false, internalAccess: true, internalRole: 'Viewer', pipDuringShare: true, pipCorner: 'tl' };
  const handler = loadHandler('../api/settings.js', {
    ...settingsGlobals,
    parseCookies: () => ({ om_session: 'fixture' }),
    sb: async (path, options = {}) => {
      if (path.startsWith('sessions?')) return [{ user_id: 'fixture-user' }];
      if (options.method === 'PATCH') { writes.push(options.body); return []; }
      return [{ sharing_prefs: saved, policy: { autoJoin: true } }];
    },
  });
  const get = response();
  await handler({ method: 'GET' }, get);
  assert.equal(get.code, 200);
  assert.equal(get.body.sharing_prefs.autoRecap, false);
  assert.equal(get.body.sharing_prefs.internalRole, 'Viewer');
  assert.equal(Object.hasOwn(get.body.sharing_prefs, 'pipDuringShare'), false);
  assert.equal(Object.hasOwn(get.body.sharing_prefs, 'pipCorner'), false);
  assert.equal(writes.length, 0);
  const post = response();
  await handler({ method: 'POST', body: { sharing_prefs: { pipDuringShare: true, pipCorner: 'br', externalAccess: true } } }, post);
  assert.equal(post.code, 200);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].sharing_prefs.autoRecap, false);
  assert.equal(writes[0].sharing_prefs.internalRole, 'Viewer');
  assert.equal(writes[0].sharing_prefs.externalAccess, true);
  assert.equal(recapPrefs.shareLevel(writes[0]), 'me', 'an older client switch alone never opens recaps while Meeting Reports is off');
  assert.equal(Object.hasOwn(writes[0].sharing_prefs, 'pipDuringShare'), false);
  assert.equal(Object.hasOwn(writes[0].sharing_prefs, 'pipCorner'), false);
  assert.equal(saved.pipDuringShare, true, 'reads do not mutate existing stored data');
});

test('settings remain closed to unauthenticated callers', async () => {
  const handler = loadHandler('../api/settings.js', { parseCookies: () => ({}), sb: async () => [] });
  const res = response();
  await handler({ method: 'POST', body: { sharing_prefs: { pipDuringShare: true } } }, res);
  assert.equal(res.code, 401);
});

test('share level: "only me" until the user chooses, explicit older choices kept, company policy clamps external', async () => {
  const run = async (row, body, org = null) => {
    const writes = [];
    const handler = loadHandler('../api/settings.js', {
      ...settingsGlobals, parseCookies: () => ({ om_session: 'fixture' }),
      sb: async (path, options = {}) => {
        if (path.startsWith('sessions?')) return [{ user_id: row.id }];
        if (path.startsWith('organizations?')) return org ? [org] : [];
        if (options.method === 'PATCH') { writes.push(options.body); return []; }
        return [row];
      },
    });
    const get = response(); await handler({ method: 'GET' }, get);
    const post = response(); if (body) await handler({ method: 'POST', body: { sharing_prefs: body } }, post);
    return { level: get.body.share_level, prefs: get.body.sharing_prefs, external: get.body.external_sharing_allowed, code: post.code, saved: writes[0] && JSON.parse(JSON.stringify(writes[0].sharing_prefs)) }; // vm objects: compare as plain JSON
  };
  const fresh = await run({ id: 't1', email: 'ana@client.example', sharing_prefs: null }, { oneClick: false });
  assert.equal(fresh.level, 'me');
  assert.equal(fresh.prefs.autoRecap, false);
  assert.deepEqual(fresh.saved, { oneClick: false }, 'defaults are never written, so "never chose" stays "never chose"');
  assert.equal((await run({ id: 't2', email: 'bob@client.example', sharing_prefs: { autoRecap: true } })).level, 'org');
  assert.equal((await run({ id: 't3', email: 'bob@client.example', sharing_prefs: { autoRecap: true, externalAccess: true } })).level, 'external');
  assert.equal((await run({ id: 't4', email: 'bob@client.example', sharing_prefs: { autoRecap: true, internalAccess: false } })).level, 'me');
  assert.equal((await run({ id: 't4b', email: 'bob@client.example', sharing_prefs: { autoRecap: true, internalAccess: false, externalAccess: true } })).level, 'me', 'internal off never became "outside my organization"');
  const chose = await run({ id: 't5', email: 'bob@client.example', sharing_prefs: {} }, { shareLevel: 'external' });
  assert.deepEqual(chose.saved, { shareLevel: 'external', autoRecap: true, internalAccess: true, externalAccess: true });
  assert.equal((await run({ id: 't6', email: 'bob@client.example', sharing_prefs: {} }, { shareLevel: 'everyone' })).code, 400);
  const company = { id: '11111111-1111-4111-8111-111111111111', name: 'Acme', bot_name: 'Acme AI', settings: { externalSharing: false } };
  const locked = await run({ id: 't7', email: 'bob@acme.example', org_id: company.id, sharing_prefs: { shareLevel: 'external' } }, { shareLevel: 'external' }, company);
  assert.equal(locked.level, 'org');
  assert.equal(locked.external, false);
  assert.equal(locked.saved.shareLevel, 'org', 'the company turned off sharing outside the company');
  const legacy = await run({ id: 't8', email: 'bob@client.example', sharing_prefs: { shareLevel: 'org' } }, { externalAccess: true, autoRecap: true });
  assert.equal(Object.hasOwn(legacy.saved, 'shareLevel'), false, 'an older client posting the switches decides through them');
  assert.equal(recapPrefs.shareLevel({ sharing_prefs: legacy.saved }), 'external');
  // Before the settings migration the company row has no settings column: no company policy, never a failed request.
  const missing = Object.assign(new Error('Supabase 400: 42703'), { code: '42703', status: 400 });
  const handler = loadHandler('../api/settings.js', {
    ...settingsGlobals, parseCookies: () => ({ om_session: 'fixture' }),
    sb: async (path) => {
      if (path.startsWith('sessions?')) return [{ user_id: 't9' }];
      if (path.startsWith('organizations?')) { if (path.includes('settings')) throw missing; return [{ id: 'o', name: 'Acme', bot_name: 'Acme AI' }]; }
      return [{ id: 't9', email: 'bob@acme.example', org_id: 'o', sharing_prefs: { shareLevel: 'external' } }];
    },
  });
  const early = response(); await handler({ method: 'GET' }, early);
  assert.equal(early.code, 200);
  assert.equal(early.body.share_level, 'external');
  assert.equal(early.body.notetaker_name, 'Acme AI');
});
