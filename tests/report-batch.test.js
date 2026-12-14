// cost-v2: the meeting report through the Message Batches API (half price, same model/prompt/output).
// No network: every Anthropic call is a mock.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { orgStubs } from "./helpers/org-stubs.mjs";
import { partialCaptureSummary, captureWindow } from "../api/lib/capture-integrity.js";
import { cameraMetadata, preserveCameraMetadata } from "../api/lib/speaker-media.js";

const P = await import("../api/lib/process.js");
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
const REPORT = { summary: "Resumen real de la reunion.", topics: ["x"], scores: { overall: 70 } };
const message = (report = REPORT) => ({ model: "claude-sonnet-5-5", stop_reason: "end_turn", usage: { input_tokens: 10000, output_tokens: 3000 }, content: [{ type: "text", text: JSON.stringify(report) }] });

test("batch mode is off unless ANALYSIS_BATCH=1, and only for the Sonnet 5.5 report", () => {
  assert.equal(P.analysisBatchEnabled({}), false);
  assert.equal(P.analysisBatchEnabled({ ANALYSIS_BATCH: "1" }), true);
  assert.equal(P.analysisBatchEnabled({ ANALYSIS_BATCH: "true" }), false);
  assert.equal(P.analysisBatchEnabled({ ANALYSIS_BATCH: "1", ANALYSIS_MODEL: "claude-haiku-5-5" }), false);
  assert.equal(P.analysisBatchWaitMs({}), 480000);
  assert.equal(P.analysisBatchWaitMs({ ANALYSIS_BATCH_WAIT_SEC: "300" }), 300000);
  assert.equal(P.analysisBatchWaitMs({ ANALYSIS_BATCH_WAIT_SEC: "5" }), 480000);
});

test("the batch request is exactly the real-time request (same model, prompt and transcript)", async () => {
  let realtime = null, batch = null;
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => { realtime = JSON.parse(init.body); return json(200, message()); };
  try { await P.analyzeTranscript("[00:01] Ana: hola equipo", "Weekly", ["ana@stafi.example", "Beto"]); } finally { globalThis.fetch = real; }
  const id = await P.submitAnalysisBatch("[00:01] Ana: hola equipo", "Weekly", ["ana@stafi.example", "Beto"], {
    fetchImpl: async (url, init) => { assert.equal(url, "https://api.anthropic.com/v1/messages/batches"); batch = JSON.parse(init.body); return json(200, { id: "msgbatch_01abc" }); },
  });
  assert.equal(id, "msgbatch_01abc");
  assert.equal(batch.requests.length, 1);
  assert.deepEqual(batch.requests[0].params, realtime);
  assert.equal(batch.requests[0].params.model, "claude-sonnet-5-5");
  assert.match(batch.requests[0].params.messages[0].content, /Known participants: Ana, Beto\./);
});

test("a failed submit returns null so the report is written in real time", async () => {
  assert.equal(await P.submitAnalysisBatch("t", "x", [], { fetchImpl: async () => json(529, { error: {} }) }), null);
  assert.equal(await P.submitAnalysisBatch("t", "x", [], { fetchImpl: async () => { throw new Error("net"); } }), null);
  assert.equal(await P.submitAnalysisBatch("t", "x", [], { fetchImpl: async () => json(200, { id: "../evil" }) }), null);
});

test("collect: pending while it runs, the report at half price when it ends, null when unusable", async () => {
  const status = (s, url = "https://api.anthropic.com/v1/messages/batches/b1/results") => json(200, { id: "b1", processing_status: s, results_url: s === "ended" ? url : null });
  const results = (line) => json(200, JSON.stringify(line) + "\n");
  const seq = (...r) => async () => r.shift();

  assert.deepEqual(await P.collectAnalysisBatch("b1", { fetchImpl: seq(status("in_progress")) }), { state: "pending" });
  assert.deepEqual(await P.collectAnalysisBatch("b1", { fetchImpl: seq(json(500, {})) }), { state: "pending" });
  assert.deepEqual(await P.collectAnalysisBatch("b1", { fetchImpl: async () => { throw new Error("net"); } }), { state: "pending" });

  const ok = await P.collectAnalysisBatch("b1", { fetchImpl: seq(status("ended"), results({ custom_id: "report", result: { type: "succeeded", message: message() } })) });
  assert.equal(ok.state, "done");
  assert.equal(ok.report.summary, REPORT.summary);
  assert.equal(ok.report.model, "claude-sonnet-5-5");
  // 10000 in x $2 + 3000 out x $10 per MTok = $0.05 real time -> $0.025 in a batch
  assert.equal(ok.report.costUsd, 0.025);

  const errored = await P.collectAnalysisBatch("b1", { fetchImpl: seq(status("ended"), results({ custom_id: "report", result: { type: "errored", error: {} } })) });
  assert.deepEqual(errored, { state: "done", report: null });
  const empty = await P.collectAnalysisBatch("b1", { fetchImpl: seq(status("ended"), results({ custom_id: "report", result: { type: "succeeded", message: message({ summary: "" }) } })) });
  assert.deepEqual(empty, { state: "done", report: null });
  assert.deepEqual(await P.collectAnalysisBatch("b1", { fetchImpl: seq(json(404, {})) }), { state: "done", report: null });
});

test("the API key never leaves api.anthropic.com (foreign results_url is refused)", async () => {
  const urls = [];
  const got = await P.collectAnalysisBatch("b1", { fetchImpl: async (url) => { urls.push(url); return json(200, { processing_status: "ended", results_url: "https://evil.example/r" }); } });
  assert.deepEqual(got, { state: "done", report: null });
  assert.equal(urls.length, 1);
});

// ---- ingest flow (same vm harness as speaker-ingest.test.js) ----------------------------------------
const source = fs.readFileSync(new URL("../api/bot/ingest.js", import.meta.url), "utf8")
  .replace(/^import .*;\r?\n/gm, "").replace("export const config", "const config").replace("export default async function handler", "async function handler");
const turns = [{ t: "00:00", speaker: "Ana", text: "Hola equipo, arrancamos." }];
async function ingest(meeting, { body = {}, batch = {}, enabled = true, now = Date.now() } = {}) {
  const calls = { realtime: 0, submit: 0, collect: 0, cancel: 0 };
  let report = null;
  const context = vm.createContext({ ...orgStubs, encodeURIComponent, console: { error() {}, log() {}, warn() {} },
    Date: class extends Date { static now() { return now; } },
    process: { env: { BOT_INGEST_SECRET: "s" } }, cameraMetadata, preserveCameraMetadata, partialCaptureSummary, captureWindow, ANALYSIS_VERSION: 13, INGEST_ANALYSIS_MS: 230000,
    sanitizeSpeakerMap: () => ({}), notifyParticipants: async () => {}, refreshTitleFromCalendar: async (m) => m.title || null,
    analyzeTranscript: async () => { calls.realtime++; return { summary: "Informe en tiempo real", scores: {}, coaching: {} }; },
    analysisBatchEnabled: () => enabled, analysisBatchWaitMs: () => 480000,
    submitAnalysisBatch: async () => { calls.submit++; return batch.submit === undefined ? "msgbatch_1" : batch.submit; },
    collectAnalysisBatch: async () => { calls.collect++; return batch.collect; },
    cancelAnalysisBatch: async () => { calls.cancel++; },
    sb: async (query, options = {}) => {
      if (query.startsWith("meetings?")) { if (options.method === "PATCH") Object.assign(meeting, options.body); return [meeting]; }
      if (query.startsWith("reports?")) { if (options.method === "PATCH") report = { ...report, ...options.body }; if (options.method === "DELETE") report = null; return report ? [report] : []; }
      if (query === "reports" && options.method === "POST") { report = options.body; return null; }
      throw new Error("Unexpected mocked database route " + query);
    },
  });
  vm.runInContext(source, context);
  const response = { code: 200, status(code) { this.code = code; return this; }, json(data) { this.body = data; } };
  await context.handler({ method: "POST", headers: {}, body: { secret: "s", meetingId: "m", durationMin: 1, turns, ...body } }, response);
  return { response, meeting, report, calls };
}
const newMeeting = (stage = {}) => ({ id: "m", user_id: "u", status: "processing", title: "Weekly", stage_info: stage });

test("ingest: an old recorder (no acceptsPending) keeps the real-time report", async () => {
  const r = await ingest(newMeeting());
  assert.equal(r.calls.submit, 0); assert.equal(r.calls.realtime, 1);
  assert.equal(r.meeting.status, "done");
});

test("ingest: with batch off the new recorder also gets the real-time report", async () => {
  const r = await ingest(newMeeting(), { body: { acceptsPending: true }, enabled: false });
  assert.equal(r.calls.submit, 0); assert.equal(r.calls.realtime, 1); assert.equal(r.response.body.ok, true);
});

test("ingest: first call submits the batch and answers pending (meeting stays processing)", async () => {
  const r = await ingest(newMeeting(), { body: { acceptsPending: true }, now: Date.parse("2026-12-14T15:00:00Z") });
  assert.equal(r.calls.submit, 1); assert.equal(r.calls.realtime, 0);
  assert.deepEqual({ ...r.response.body }, { ok: false, pending: "analysis", retryAfterSec: 20 });
  assert.equal(r.meeting.status, "processing");
  assert.equal(r.meeting.stage_info.analysisBatch.id, "msgbatch_1");
  assert.equal(r.report, null);
});

test("ingest: still running -> pending again without a new batch", async () => {
  const at = "2026-12-14T15:00:00.000Z";
  const r = await ingest(newMeeting({ analysisBatch: { id: "msgbatch_1", at } }), { body: { acceptsPending: true }, batch: { collect: { state: "pending" } }, now: Date.parse(at) + 60000 });
  assert.equal(r.calls.submit, 0); assert.equal(r.calls.collect, 1); assert.equal(r.calls.realtime, 0);
  assert.equal(r.response.body.pending, "analysis");
});

test("ingest: batch ended -> the batch report is saved, no real-time call", async () => {
  const at = "2026-12-14T15:00:00.000Z";
  const rep = { summary: "Informe por batch", scores: {}, coaching: {} };
  Object.defineProperty(rep, "costUsd", { value: 0.03, enumerable: false });
  const r = await ingest(newMeeting({ analysisBatch: { id: "msgbatch_1", at } }), { body: { acceptsPending: true }, batch: { collect: { state: "done", report: rep } }, now: Date.parse(at) + 150000 });
  assert.equal(r.calls.realtime, 0); assert.equal(r.response.body.ok, true);
  assert.equal(r.meeting.status, "done");
  assert.match(r.report.summary, /Informe por batch/);
  assert.equal(r.meeting.stage_info.analysisBatch, undefined);
  assert.equal(r.meeting.stage_info.analysisBatchSec, 150);
  assert.equal(r.meeting.stage_info.analysisCostUsd, 0.03);
});

test("ingest: too slow -> cancel the batch and write the report in real time", async () => {
  const at = "2026-12-14T15:00:00.000Z";
  const r = await ingest(newMeeting({ analysisBatch: { id: "msgbatch_1", at } }), { body: { acceptsPending: true }, batch: { collect: { state: "pending" } }, now: Date.parse(at) + 9 * 60000 });
  assert.equal(r.calls.cancel, 1); assert.equal(r.calls.realtime, 1);
  assert.equal(r.meeting.status, "done");
  assert.equal(r.meeting.stage_info.analysisBatch, undefined);
  assert.equal(r.meeting.stage_info.analysisBatchFallback, "pending");
});

test("ingest: unusable batch result or failed submit -> real time, never a lost report", async () => {
  const at = "2026-12-14T15:00:00.000Z";
  const bad = await ingest(newMeeting({ analysisBatch: { id: "msgbatch_1", at } }), { body: { acceptsPending: true }, batch: { collect: { state: "done", report: null } }, now: Date.parse(at) + 120000 });
  assert.equal(bad.calls.realtime, 1); assert.equal(bad.meeting.status, "done");
  const noSubmit = await ingest(newMeeting(), { body: { acceptsPending: true }, batch: { submit: null } });
  assert.equal(noSubmit.calls.submit, 1); assert.equal(noSubmit.calls.realtime, 1); assert.equal(noSubmit.meeting.status, "done");
});
