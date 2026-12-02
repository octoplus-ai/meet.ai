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
  assert.equal(calls[0].max_tokens, 11000);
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
    assert.equal(calls[1].thinking, undefined); assert.equal(calls[1].max_tokens, 8000);
    assert.equal(result.summary, 'Acordamos el plan.');
  } finally { console.warn = warn; }
});

test('an outage is not retried on another model', async () => {
  const { calls } = await withFetch([new Response('{}', { status: 529 })], () => analyzeTranscript('[0:01] Ana: hola', 'Weekly', []).catch((e) => e));
  assert.equal(calls.length, 1);
});
