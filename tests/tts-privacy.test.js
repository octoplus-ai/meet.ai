import test from 'node:test';
import assert from 'node:assert/strict';
import { createTtsHandler } from '../api/tts.js';

const audio = Buffer.from('fixture-mp3');
function fixture({ env = { OPENAI_API_KEY: 'fixture-key' }, session = [{ user_id: 'fixture-user' }], failure = null, upstream = null } = {}) {
  const queries = [], requests = [];
  const handler = createTtsHandler({
    env,
    database: async query => {
      queries.push(query);
      if (failure === 'database') throw new Error('private database diagnostic');
      assert.match(query, /^sessions\?token=eq\./);
      assert.match(query, /&expires_at=gt\./);
      return session;
    },
    request: async (url, options) => {
      requests.push({ url, options });
      // Reject every unexpected network destination, including public cache reads
      // and storage uploads. This fixture never makes a real request.
      assert.equal(url, 'https://api.openai.com/v1/audio/speech');
      if (failure === 'network') throw new Error('private provider diagnostic');
      return upstream || { ok: true, arrayBuffer: async () => audio };
    },
  });
  async function invoke({ method = 'POST', cookie = 'om_session=fixture-session', body = { text: '  A\n private   subtitle. ', speaker: 'Speaker A', lang: 'es' } } = {}) {
    const res = {
      statusCode: 200, headers: {}, body: undefined,
      setHeader(key, value) { this.headers[key.toLowerCase()] = value; },
      status(value) { this.statusCode = value; return this; },
      json(value) { this.body = value; return this; },
      end(value) { this.body = value; return this; },
    };
    await handler({ method, headers: cookie ? { cookie } : {}, body }, res);
    assert.equal(res.headers['cache-control'], 'private, no-store');
    return res;
  }
  return { invoke, queries, requests };
}

test('authenticated TTS returns private audio with no storage reads or writes, including repeat requests', async () => {
  const f = fixture();
  for (let i = 0; i < 2; i++) {
    const res = await f.invoke();
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['content-type'], 'audio/mpeg');
    assert.deepEqual(res.body, audio);
  }
  assert.equal(f.queries.length, 2);
  assert.equal(f.requests.length, 2);
  const { options } = f.requests[0];
  assert.equal(options.redirect, 'error');
  assert.equal(options.method, 'POST');
  assert.equal(options.headers.Authorization, 'Bearer fixture-key');
  const payload = JSON.parse(options.body);
  assert.equal(payload.model, 'tts-1');
  assert.equal(payload.input, 'A private subtitle.');
  assert.equal(payload.response_format, 'mp3');
  assert.equal(payload.voice, JSON.parse(f.requests[1].options.body).voice);
  assert.ok(['onyx', 'nova', 'echo', 'shimmer', 'fable', 'alloy'].includes(payload.voice));
});

test('missing or expired sessions cannot call OpenAI', async () => {
  const missing = fixture();
  assert.equal((await missing.invoke({ cookie: '' })).statusCode, 401);
  assert.equal(missing.queries.length, 0);
  assert.equal(missing.requests.length, 0);
  const expired = fixture({ session: [] });
  assert.equal((await expired.invoke()).statusCode, 401);
  assert.equal(expired.requests.length, 0);
});

test('model, voice overrides and 800-character limit remain compatible', async () => {
  const f = fixture({ env: { OPENAI_API_KEY: 'fixture-key', OPENAI_TTS_MODEL: 'tts-1-hd', OPENAI_TTS_VOICE: 'alloy' } });
  assert.equal((await f.invoke({ body: { text: 'x'.repeat(900) } })).statusCode, 200);
  assert.deepEqual(JSON.parse(f.requests[0].options.body), { model: 'tts-1-hd', voice: 'alloy', input: 'x'.repeat(800), response_format: 'mp3' });
});

test('missing provider configuration preserves the 501 fallback contract without network', async () => {
  const f = fixture({ env: {} });
  const res = await f.invoke();
  assert.equal(res.statusCode, 501);
  assert.deepEqual(res.body, { error: 'no_tts_key' });
  assert.equal(f.requests.length, 0);
  assert.equal(f.queries.length, 0);
});

test('method, malformed JSON and empty text errors are not cacheable or sent upstream', async () => {
  const f = fixture();
  assert.equal((await f.invoke({ method: 'GET' })).statusCode, 405);
  assert.equal((await f.invoke({ body: '{private-invalid-json' })).statusCode, 400);
  assert.equal((await f.invoke({ body: { text: ' \n ' } })).statusCode, 400);
  assert.equal(f.requests.length, 0);
});

test('provider rejection does not read or expose provider diagnostics', async () => {
  let bodyReads = 0;
  const f = fixture({ upstream: {
    ok: false,
    text: async () => { bodyReads++; return 'private meeting text and provider secret'; },
    arrayBuffer: async () => { bodyReads++; throw new Error('private audio'); },
  } });
  const res = await f.invoke();
  assert.equal(res.statusCode, 502);
  assert.deepEqual(res.body, { error: 'tts_failed' });
  assert.equal(bodyReads, 0);
});

test('network, database and malformed-cookie failures return only a generic uncached error', async () => {
  for (const failure of ['network', 'database']) {
    const f = fixture({ failure });
    const res = await f.invoke();
    assert.equal(res.statusCode, 500);
    assert.deepEqual(res.body, { error: 'tts_failed' });
    if (failure === 'database') assert.equal(f.requests.length, 0);
  }
  const f = fixture();
  assert.deepEqual((await f.invoke({ cookie: 'om_session=%invalid' })).body, { error: 'tts_failed' });
  assert.equal(f.requests.length, 0);
});
