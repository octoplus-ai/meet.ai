// cost-v2: a report-format upgrade re-analyzes only the user's most recent meetings in the background;
// any other outdated report is refreshed on demand by meetingId, and missing reports are always repaired.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.ANTHROPIC_API_KEY ||= 'offline-fixture';
const { createReprocessHandler, CATCH_UP_LIMIT } = await import('../api/reprocess-stale.js');
const { ANALYSIS_VERSION } = await import('../api/lib/process.js');

const T0 = Date.parse('2026-12-13T12:00:00Z');
const row = (i, report = {}) => ({ id: `m${i}`, user_id: 'owner', status: 'done', capture_mode: 'inhouse_bot', stage_info: {},
  reports: { summary: 'Saved summary.', transcript: '[0:00] Person: a synthetic transcript long enough to analyze again.', report_version: ANALYSIS_VERSION - 1, ...report } });

function fixture(rows) {
  const analyzed = [];
  const database = async (path, opts = {}) => {
    if (path.startsWith('sessions?')) return [{ user_id: 'owner' }];
    if (opts.method === 'PATCH') { const id = decodeURIComponent(path.match(/id=eq\.([^&]+)/)[1]); const r = rows.find((x) => x.id === id); Object.assign(r, opts.body); return [r]; }
    if (path.startsWith('meetings?user_id=eq.')) return rows;
    if (path.startsWith('meetings?id=eq.')) { const id = decodeURIComponent(path.match(/id=eq\.([^&]+)/)[1]); return rows.filter((x) => x.id === id); }
    throw new Error('unexpected ' + path);
  };
  const handler = createReprocessHandler({ database, now: () => T0, makeLease: () => 'lease', validateOrigin: () => true,
    analyze: async (meeting) => { analyzed.push(meeting.id); return { ok: true }; } });
  const run = async (body) => {
    const res = { code: 0, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await handler({ method: 'POST', headers: { cookie: 'om_session=fixture' }, body }, res);
    return res;
  };
  return { run, analyzed };
}

test('background catch-up is limited to the most recent meetings', async () => {
  assert.equal(CATCH_UP_LIMIT, 10);
  const rows = Array.from({ length: 30 }, (_, i) => row(i)); // newest first, like the query
  const f = fixture(rows);
  const res = await f.run();
  assert.deepEqual(f.analyzed, ['m0']);
  assert.equal(res.body.remaining, CATCH_UP_LIMIT - 1);
});

test('an older outdated report is refreshed when targeted; a missing report is repaired even if old', async () => {
  const rows = Array.from({ length: 30 }, (_, i) => row(i, { report_version: ANALYSIS_VERSION }));
  rows[25] = row(25);
  rows[27] = row(27, { summary: '', report_version: ANALYSIS_VERSION });
  const f = fixture(rows);
  await f.run();
  assert.deepEqual(f.analyzed, ['m27'], 'missing report repaired, old outdated one left alone');
  const g = fixture(rows.map((r) => ({ ...r, stage_info: {} })));
  await g.run({ meetingId: 'm25' });
  assert.deepEqual(g.analyzed, ['m25']);
});
