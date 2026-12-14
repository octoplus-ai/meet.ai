// The meeting report runs on Claude Sonnet 5.5 with thinking off, and a request that model rejects
// falls back once to the proven Sonnet 4.6 setup instead of losing the report. No network: fetch is mocked.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.ANTHROPIC_API_KEY = 'fixture-key';
const { analyzeTranscript } = await import('../api/lib/process.js');
const report = { summary: 'Acordamos el plan.', topics: [], actionItems: [], scores: { overall: 80 } };
const ok = (body, model = 'claude-sonnet-5-5') => new Response(JSON.stringify({ model, stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(body) }] }), { status: 200 });

async function withFetch(responses, fn) {
  const calls = [], real = globalThis.fetch;
  globalThis.fetch = async (url, init) => { calls.push(JSON.parse(init.body)); return responses.shift(); };
  try { return { result: await fn(), calls }; } finally { globalThis.fetch = real; }
}

test('reports use Sonnet 5.5 with thinking off and read only the text blocks', async () => {
  const { result, calls } = await withFetch([ok(report)], () => analyzeTranscript('[0:01] Ana: hola', 'Weekly', ['Ana']));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, 'claude-sonnet-5-5');
  assert.deepEqual(calls[0].thinking, { type: 'between_tools' });
  assert.equal(calls[0].max_tokens, 14000);
  assert.equal(calls[0].temperature, undefined, 'Sonnet 5.5 rejects non-default sampling parameters');
  assert.equal(result.summary, 'Acordamos el plan.');
  assert.equal(result.model, 'claude-sonnet-5-5');
  assert.equal(Object.keys(result).includes('model'), false, 'the model name is never saved inside the report');
});

test('a request Sonnet 5.5 rejects is retried once on Sonnet 4.6, never lost', async () => {
  const warn = console.warn; console.warn = () => {};
  try {
    const { result, calls } = await withFetch([new Response('{"type":"error"}', { status: 400 }), ok(report)], () => analyzeTranscript('[0:01] Ana: hola', 'Weekly', []));
    assert.deepEqual(calls.map((c) => c.model), ['claude-sonnet-5-5', 'claude-sonnet-4-6']);
    assert.equal(calls[1].thinking, undefined); assert.equal(calls[1].max_tokens, 10000);
    assert.equal(result.summary, 'Acordamos el plan.');
  } finally { console.warn = warn; }
});

test('an outage is not retried on another model', async () => {
  const { calls } = await withFetch([new Response('{}', { status: 529 })], () => analyzeTranscript('[0:01] Ana: hola', 'Weekly', []).catch((e) => e));
  assert.equal(calls.length, 1);
});

const cut = (text, stop = 'max_tokens') => new Response(JSON.stringify({ model: 'claude-sonnet-5-5', stop_reason: stop, content: [{ type: 'text', text }] }), { status: 200 });

test('a report cut off at max_tokens is repaired instead of coming back empty', async () => {
  const warn = console.warn; console.warn = () => {};
  try {
    const full = JSON.stringify({ summary: 'Revisamos el piloto de tres horas.', topics: ['Piloto', 'Costos'], chapters: [{ title: 'Inicio', summary: 'Contexto', t: '0:01', points: ['a'] }], highlights: [{ text: 'Una frase', t: '1:02:03' }] });
    const { result } = await withFetch([cut(full.slice(0, full.indexOf('"highlights"') + 30))], () => analyzeTranscript('[0:01] Ana: hola', 'Piloto', []));
    assert.equal(result.summary, 'Revisamos el piloto de tres horas.');
    assert.deepEqual(result.topics, ['Piloto', 'Costos']);
    assert.equal(result.chapters.length, 1);
    assert.equal(result.model, 'claude-sonnet-5-5');
  } finally { console.warn = warn; }
});

test('unusable output without a summary still returns the empty report (the bot retries)', async () => {
  const error = console.error; console.error = () => {};
  try {
    const { result } = await withFetch([cut('{"summary": "Revisamos el pil')], () => analyzeTranscript('[0:01] Ana: hola', 'Piloto', []));
    assert.equal(result.summary, '');
  } finally { console.error = error; }
});

const okUsage = (body, model, usage) => new Response(JSON.stringify({ model, stop_reason: 'end_turn', usage, content: [{ type: 'text', text: JSON.stringify(body) }] }), { status: 200 });

async function withEnv(vars, fn) {
  const saved = {};
  for (const k of Object.keys(vars)) { saved[k] = process.env[k]; if (vars[k] == null) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return await fn(); } finally { for (const k of Object.keys(saved)) { if (saved[k] == null) delete process.env[k]; else process.env[k] = saved[k]; } }
}

test('ANALYSIS_MODEL unset or unknown keeps Sonnet 5.5', async () => {
  const { analysisParams } = await import('../api/lib/process.js');
  assert.deepEqual(analysisParams({}), { model: 'claude-sonnet-5-5', thinking: { type: 'between_tools' }, max_tokens: 14000 });
  const warn = console.warn; console.warn = () => {};
  try { assert.equal(analysisParams({ ANALYSIS_MODEL: 'gpt-x' }).model, 'claude-sonnet-5-5'); } finally { console.warn = warn; }
});

test('Haiku 5.5 is opt-in, with adaptive thinking set by ANALYSIS_EFFORT', async () => {
  const { analysisParams } = await import('../api/lib/process.js');
  assert.deepEqual(analysisParams({ ANALYSIS_MODEL: 'claude-haiku-5-5' }), { model: 'claude-haiku-5-5', max_tokens: 24000, output_config: { effort: 'medium' } });
  assert.equal(analysisParams({ ANALYSIS_MODEL: 'claude-haiku-5-5', ANALYSIS_EFFORT: 'low' }).output_config.effort, 'low');
  assert.equal(analysisParams({ ANALYSIS_MODEL: 'claude-haiku-5-5', ANALYSIS_EFFORT: 'max' }).output_config.effort, 'medium');
  await withEnv({ ANALYSIS_MODEL: 'claude-haiku-5-5' }, async () => {
    const usage = { input_tokens: 20000, output_tokens: 8000, cache_creation_input_tokens: 0, cache_read_input_tokens: 4000 };
    const { result, calls } = await withFetch([okUsage(report, 'claude-haiku-5-5', usage)], () => analyzeTranscript('[0:01] Ana: hola', 'Weekly', []));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].model, 'claude-haiku-5-5');
    assert.equal(calls[0].thinking, undefined);
    assert.equal(result.model, 'claude-haiku-5-5');
    assert.ok(Math.abs(result.costUsd - (20000 * 0.10 + 8000 * 0.50 + 4000 * 0.01) / 1e6) < 1e-9);
    assert.equal(Object.keys(result).includes('costUsd'), false);
  });
});

test('a cheaper model that gives no usable report is redone on Sonnet 5.5', async () => {
  const warn = console.warn; console.warn = () => {};
  try {
    await withEnv({ ANALYSIS_MODEL: 'claude-haiku-5-5' }, async () => {
      const bad = new Response(JSON.stringify({ model: 'claude-haiku-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: 'sorry' }] }), { status: 200 });
      const { result, calls } = await withFetch([bad, ok(report)], () => analyzeTranscript('[0:01] Ana: hola', 'Weekly', []));
      assert.deepEqual(calls.map((c) => c.model), ['claude-haiku-5-5', 'claude-sonnet-5-5']);
      assert.equal(result.summary, 'Acordamos el plan.');
      assert.equal(result.model, 'claude-sonnet-5-5');
    });
  } finally { console.warn = warn; }
});

test('a request the cheaper model rejects goes to Sonnet 5.5, then Sonnet 4.6', async () => {
  const warn = console.warn; console.warn = () => {};
  try {
    await withEnv({ ANALYSIS_MODEL: 'claude-haiku-5-5' }, async () => {
      const { result, calls } = await withFetch([new Response('{}', { status: 400 }), new Response('{}', { status: 400 }), ok(report, 'claude-sonnet-4-6')], () => analyzeTranscript('[0:01] Ana: hola', 'Weekly', []));
      assert.deepEqual(calls.map((c) => c.model), ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-sonnet-4-6']);
      assert.equal(result.summary, 'Acordamos el plan.');
    });
  } finally { console.warn = warn; }
});

test('analysis cost follows the published prices, including the Haiku long-prompt tier', async () => {
  const { analysisCostUsd } = await import('../api/lib/process.js');
  assert.equal(analysisCostUsd('claude-sonnet-5-5', { input_tokens: 1e6, output_tokens: 1e6 }), 12);
  assert.equal(analysisCostUsd('claude-sonnet-5-5', { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 1e6, cache_read_input_tokens: 1e6 }), 4.1);
  assert.equal(analysisCostUsd('claude-haiku-5-5', { input_tokens: 50000, output_tokens: 10000 }), (50000 * 0.10 + 10000 * 0.50) / 1e6);
  assert.equal(analysisCostUsd('claude-haiku-5-5', { input_tokens: 90000, output_tokens: 10000, cache_read_input_tokens: 20000 }), (90000 * 0.50 + 10000 * 2.50 + 20000 * 0.05) / 1e6);
  assert.equal(analysisCostUsd('unknown', { input_tokens: 1 }), 0);
  assert.equal(analysisCostUsd('claude-sonnet-5-5', null), 0);
});

test('the bot ingest waits longer for long transcripts but leaves time inside its 300 s limit', async () => {
  const { MAX_ANALYSIS_MS, INGEST_ANALYSIS_MS } = await import('../api/lib/process.js');
  const { config } = await import('../api/bot/ingest.js');
  assert.equal(MAX_ANALYSIS_MS, 240000);
  assert.ok(INGEST_ANALYSIS_MS > 180000 && INGEST_ANALYSIS_MS <= MAX_ANALYSIS_MS);
  assert.ok(config.maxDuration * 1000 - INGEST_ANALYSIS_MS >= 60000);
  const source = (await import('node:fs')).readFileSync(new URL('../api/bot/ingest.js', import.meta.url), 'utf8');
  assert.match(source, /analyzeTranscript\(text, title, hintNames, \{ timeoutMs: INGEST_ANALYSIS_MS \}\)/);
});
