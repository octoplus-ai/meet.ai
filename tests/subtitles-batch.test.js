// Subtitle fallback translation stays aligned line by line: numbered batches, a batch with the wrong count is
// split and retried, and only an unrecoverable single line is left blank (never a shift of everything after it).
import test from 'node:test';
import assert from 'node:assert/strict';
import { haikuTranslate, SUB_BATCH } from '../api/pretranslate.js';

const src = Array.from({ length: 250 }, (_, i) => `line ${i}`);
const tr = (chunk) => chunk.map((t) => t.replace('line', 'linea'));

test('batches of SUB_BATCH, in order, exact length', async () => {
  const sizes = [];
  const out = await haikuTranslate(src, 'Spanish', { call: async (chunk) => { sizes.push(chunk.length); return tr(chunk); } });
  assert.deepEqual(out, tr(src));
  assert.deepEqual(sizes.sort((a, b) => b - a), [SUB_BATCH, SUB_BATCH, 50]);
});

test('a batch that merges or drops a line is split and retried, so nothing shifts', async () => {
  let failedOnce = false;
  const call = async (chunk) => {
    if (!failedOnce && chunk.includes('line 120')) { failedOnce = true; return tr(chunk).slice(1); } // dropped line
    return tr(chunk);
  };
  assert.deepEqual(await haikuTranslate(src, 'Spanish', { call }), tr(src));
});

test('an unrecoverable line stays blank in place; all failing -> null so the caller answers 502', async () => {
  const call = async (chunk) => (chunk.length === 1 && chunk[0] === 'line 7' ? null : chunk.includes('line 7') ? tr(chunk).slice(1) : tr(chunk));
  const out = await haikuTranslate(src, 'Spanish', { call });
  assert.equal(out.length, src.length);
  assert.equal(out[7], '');
  assert.equal(out[8], 'linea 8');
  assert.equal(out[6], 'linea 6');
  assert.equal(await haikuTranslate(src.slice(0, 3), 'Spanish', { call: async () => { throw new Error('down'); } }), null);
});

test('dashes are replaced like before', async () => {
  const out = await haikuTranslate(['a'], 'Spanish', { call: async () => ['uno — dos – tres'] });
  assert.deepEqual(out, ['uno - dos - tres']);
});
