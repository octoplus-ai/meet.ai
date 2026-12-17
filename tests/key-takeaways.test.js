// Key takeaways (Stafi sheet): 3-5 bullets below the summary, in the shared view and in the recap email.
// No network and no database: every provider and PostgREST call is a mock.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { cleanTakeaways, saveReportRow, KEY_TAKEAWAYS_MAX } from "../api/lib/key-takeaways.js";
import { reportEmail } from "../api/lib/email.js";
import { reportTranslationSource } from "../api/lib/report-translation.js";
import { translatedMeeting } from "../src/report-translation.js";
import { rtmsReport } from "../api/lib/zoom-delivery.js";

const P = await import("../api/lib/process.js");
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
const answer = (report) => ({ model: "claude-sonnet-5-5", stop_reason: "end_turn", usage: { input_tokens: 1000, output_tokens: 300 }, content: [{ type: "text", text: JSON.stringify(report) }] });
const missingColumn = (code) => Object.assign(new Error("Supabase 400: " + code), { code, status: 400 });

test("cleanTakeaways keeps 5 clean strings: no emails, no list markers, no long dashes, no duplicates", () => {
  assert.equal(KEY_TAKEAWAYS_MAX, 5);
  assert.deepEqual(cleanTakeaways(undefined), []);
  assert.deepEqual(cleanTakeaways("not a list"), []);
  assert.deepEqual(cleanTakeaways([
    "- Stafi aprueba el piloto con 25 licencias",
    { text: "2. ana.perez@stafi.com lidera la migración — fecha 15/1" },
    42, null, "   ", { nope: true },
    "Stafi aprueba el piloto con 25 licencias",
    "  Presupuesto   US$ 3.000  ",
    "• Cuarto punto", "Quinto punto", "Sexto punto (sobra)",
  ]), [
    "Stafi aprueba el piloto con 25 licencias",
    "ana.perez lidera la migración - fecha 15/1",
    "Presupuesto US$ 3.000",
    "Cuarto punto",
    "Quinto punto",
  ]);
  assert.equal(cleanTakeaways(["x".repeat(900)])[0].length, 400);
});

test("saveReportRow retries once without key_takeaways when the column does not exist yet", async () => {
  for (const code of ["PGRST204", "42703"]) {
    const bodies = [];
    const write = async (body) => { bodies.push(body); if (bodies.length === 1) throw missingColumn(code); return ["saved"]; };
    const result = await saveReportRow(write, { meeting_id: "m1", summary: "s", key_takeaways: ["a"] });
    assert.deepEqual(result, ["saved"]);
    assert.equal(bodies.length, 2);
    assert.deepEqual(bodies[1], { meeting_id: "m1", summary: "s" });
  }
});

test("saveReportRow rethrows every other error and never retries a row without the field", async () => {
  let calls = 0;
  await assert.rejects(saveReportRow(async () => { calls++; throw Object.assign(new Error("Supabase 409: 23505"), { code: "23505" }); }, { key_takeaways: [] }), /23505/);
  assert.equal(calls, 1);
  calls = 0;
  await assert.rejects(saveReportRow(async () => { calls++; throw missingColumn("PGRST204"); }, { summary: "s" }), /PGRST204/);
  assert.equal(calls, 1);
  assert.equal(await saveReportRow(async (b) => b.key_takeaways, { key_takeaways: ["ok"] }).then((x) => x[0]), "ok");
});

test("the report prompt asks for keyTakeaways in the meeting language, and the answer is normalized", async () => {
  let sent = null;
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => { sent = JSON.parse(init.body); return json(200, answer({ summary: "Resumen.", keyTakeaways: ["- Se aprobó el piloto", "beto@stafi.example define el precio", 7] })); };
  let report;
  try { report = await P.analyzeTranscript("[00:01] Ana: hola equipo", "Weekly", ["Ana"]); } finally { globalThis.fetch = real; }
  const system = (Array.isArray(sent.system) ? sent.system.map((b) => b.text).join("\n") : String(sent.system));
  assert.match(system, /"keyTakeaways": string\[\] \(3-5 key takeaways/);
  assert.match(system, /human-readable text value \(summaryShort, summary, keyTakeaways, topics/);
  assert.deepEqual(report.keyTakeaways, ["Se aprobó el piloto", "beto define el precio"]);
});

test("a report without keyTakeaways (old prompt or empty answer) gets an empty list", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => json(200, answer({ summary: "Resumen." }));
  try { assert.deepEqual((await P.analyzeTranscript("[00:01] Ana: hola", "W", [])).keyTakeaways, []); } finally { globalThis.fetch = real; }
});

test("the Batch API path normalizes keyTakeaways the same way", async () => {
  const seq = (...r) => async () => r.shift();
  const got = await P.collectAnalysisBatch("b1", { fetchImpl: seq(
    json(200, { id: "b1", processing_status: "ended", results_url: "https://api.anthropic.com/v1/messages/batches/b1/results" }),
    { ok: true, status: 200, text: async () => JSON.stringify({ custom_id: "report", result: { type: "succeeded", message: answer({ summary: "Resumen.", keyTakeaways: ["1) Uno", "Dos"] }) } }) + "\n" },
  ) });
  assert.deepEqual(got.report.keyTakeaways, ["Uno", "Dos"]);
});

test("every report writer stores key_takeaways through the missing-column fallback", () => {
  const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");
  const proc = read("api/lib/process.js");
  assert.match(proc, /key_takeaways: cleanTakeaways\(ai\.keyTakeaways\),\r?\n    action_items/); // Recall insert
  assert.match(proc, /key_takeaways: cleanTakeaways\(ai\.keyTakeaways\),\r?\n    topics/); // re-analysis patch
  assert.equal((proc.match(/saveReportRow\(\(body\) => sb\(/g) || []).length, 2);
  for (const f of ["api/bot/ingest.js", "api/media/ingest.js"]) {
    const src = read(f);
    assert.match(src, /key_takeaways: cleanTakeaways\(ai\.keyTakeaways\)/, f);
    assert.match(src, /saveReportRow\(\(body\) => sb\("reports", \{ method: "POST", body \}\), reportRow\)/, f);
  }
  const sql = read("migrations/20261216_report_key_takeaways.sql");
  assert.match(sql, /add column if not exists key_takeaways jsonb/);
});

test("the Zoom RTMS report carries the takeaways", () => {
  const row = rtmsReport({ summary: "S", keyTakeaways: ["A", "a@b.co dijo B"] }, [{ text: "hola", speaker: "Ana", t: "" }], [], {}, 13);
  assert.deepEqual(row.key_takeaways, ["A", "a dijo B"]);
});

test("recap email: takeaways below the summary, escaped, in HTML and text; nothing when absent", () => {
  const withK = reportEmail({ title: "Weekly", summary: "Resumen corto.", keyTakeaways: ["Precio <b>US$ 29</b>", "Piloto & Stafi"], viewUrl: "https://meet.example.invalid/x" });
  assert.match(withK.html, /Key takeaways/);
  assert.match(withK.html, /Precio &lt;b&gt;US\$ 29&lt;\/b&gt;/);
  assert.match(withK.html, /Piloto &amp; Stafi/);
  assert.ok(withK.html.indexOf("Resumen corto.") < withK.html.indexOf("Key takeaways"));
  assert.ok(withK.html.indexOf("Key takeaways") < withK.html.indexOf("View Report"));
  assert.match(withK.text, /Resumen corto\.\nKey takeaways:\n- Precio <b>US\$ 29<\/b>\n- Piloto & Stafi/);
  for (const keyTakeaways of [undefined, [], null]) {
    const without = reportEmail({ title: "Weekly", summary: "Resumen corto.", keyTakeaways });
    assert.doesNotMatch(without.html, /Key takeaways/);
    assert.doesNotMatch(without.text, /Key takeaways/);
  }
});

test("translation: takeaways are translated when present; old reports keep the same source hash", () => {
  const meeting = (report) => ({ id: "m1", status: "done", title: "Weekly", reports: [report] });
  const base = { summary: "Resumen.", topics: ["Plan"], next_steps: ["Revisar"] };
  const old = reportTranslationSource(meeting(base));
  assert.equal(Object.hasOwn(old.projection.report, "key_takeaways"), false);
  assert.equal(reportTranslationSource(meeting({ ...base, key_takeaways: [] })).sourceHash, old.sourceHash);
  assert.equal(reportTranslationSource(meeting({ ...base, key_takeaways: null })).sourceHash, old.sourceHash);
  const withK = reportTranslationSource(meeting({ ...base, key_takeaways: ["Se aprobó el piloto"] }));
  assert.deepEqual(withK.projection.report.key_takeaways, ["Se aprobó el piloto"]);
  assert.ok(withK.items.some((item) => item.text === "Se aprobó el piloto" && item.path.join(".") === "report.key_takeaways.0"));
  assert.notEqual(withK.sourceHash, old.sourceHash);
});

test("translated view shows the translated takeaways", () => {
  const original = { id: "m1", summary: "Resumen", keyTakeaways: ["Se aprobó el piloto"], coaching: {} };
  const raw = { id: "m1", reports: { summary: "Resumen", key_takeaways: ["Se aprobó el piloto"] } };
  const adapt = (v) => ({ ...v, summary: v.reports.summary, keyTakeaways: v.reports.key_takeaways || [], coaching: {} });
  const out = translatedMeeting(original, raw, { report: { summary: "Summary", key_takeaways: ["The pilot was approved"] } }, adapt);
  assert.deepEqual(out.keyTakeaways, ["The pilot was approved"]);
});

test("UI: section right below the summary, only when there are takeaways, with en/es and 18 languages", async () => {
  const app = fs.readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /keyTakeaways: "Key takeaways"/);
  assert.match(app, /keyTakeaways: "Puntos clave"/);
  assert.match(app, /keyTakeaways: Array\.isArray\(r\.key_takeaways\)/);
  const summaryCard = app.indexOf('<Card title={tr("summary")}');
  const takeaways = app.indexOf('{meeting.keyTakeaways?.length > 0 && (');
  const actions = app.indexOf('<Card title={tr("actionItems")}');
  assert.ok(summaryCard > 0 && summaryCard < takeaways && takeaways < actions);
  const { EXTRA_LANGS } = await import("../src/i18n-extra.js");
  assert.equal(Object.keys(EXTRA_LANGS).length, 18);
  for (const [lang, strings] of Object.entries(EXTRA_LANGS)) {
    assert.equal(typeof strings.keyTakeaways, "string", lang);
    assert.doesNotMatch(strings.keyTakeaways, /[—–]/, lang);
  }
});
