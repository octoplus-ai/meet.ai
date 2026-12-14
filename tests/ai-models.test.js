// cost-v2 guard: every server-side Claude call uses the current, cheaper models (Sonnet 5.5 at US$2/10 per MTok
// instead of Sonnet 4.6 at US$3/15) and never sends sampling params the 5.5 models reject with a 400.
// Exceptions are explicit: the report's last-resort fallback (process.js) and the subtitle fallback, which stays
// on Haiku 4.5 because Haiku 5.5 lost the blind subtitle A/B (14/12: 4.67 vs 6.83, one batch left in English).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const files = (dir) => readdirSync(dir).flatMap((name) => {
  const full = path.join(dir, name);
  return statSync(full).isDirectory() ? files(full) : full.endsWith('.js') ? [full] : [];
});
const api = files('api').map((file) => ({ file: file.replace(/\\/g, '/'), src: readFileSync(file, 'utf8') }));

test('Sonnet 4.6 only survives as the report fallback; Haiku 4.5 only as the subtitle fallback', () => {
  for (const { file, src } of api) {
    if (src.includes('claude-sonnet-4-6')) assert.equal(file, 'api/lib/process.js', `${file} still calls Sonnet 4.6`);
    if (/claude-haiku-4-5/.test(src)) assert.equal(file, 'api/pretranslate.js', `${file} calls Haiku 4.5`);
  }
});

test('files that call a 5.5 model never send temperature (400 "deprecated for this model")', () => {
  for (const { file, src } of api) {
    if (!/claude-(sonnet|haiku)-5-5/.test(src)) continue;
    assert.doesNotMatch(src, /\btemperature\s*:/, file);
  }
});

test('the client proxy pins Sonnet 5.5 and forwards only the fields the app sends', () => {
  const src = readFileSync('api/anthropic.js', 'utf8');
  assert.match(src, /const PROXY_MODEL = "claude-sonnet-5-5";/);
  assert.match(src, /model: PROXY_MODEL,/);
  assert.doesNotMatch(src, /\.\.\.body\b/, 'no passthrough of arbitrary fields (tools, sampling params, stream)');
  for (const f of ['api/ask.js', 'api/document.js', 'api/followup.js', 'api/slides.js']) {
    assert.match(readFileSync(f, 'utf8'), /model: MODEL, thinking: THINKING,/, f);
  }
});
