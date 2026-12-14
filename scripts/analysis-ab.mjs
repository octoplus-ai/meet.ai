#!/usr/bin/env node
// A/B of the meeting report: Sonnet 5.5 (today) vs Haiku 5.5 (20x cheaper per token) on REAL stored transcripts,
// graded by a blind judge. Decides whether ANALYSIS_MODEL=claude-haiku-5-5 can go live without losing quality.
//
// It SPENDS MONEY (each meeting: one Sonnet report + one Haiku report + one judge call, about US$0.20 for a
// 1 h meeting). Without --confirm-spend it only prints the plan and the estimate.
//
//   node scripts/analysis-ab.mjs [--n 12] [--effort medium] [--out ab-out] [--confirm-spend]
//
// Needs in the environment (never in this file): ANTHROPIC_API_KEY, SUPABASE_SERVICE_ROLE_KEY and the Supabase
// URL the app already uses. Reads only (GET); writes nothing to the database. Output: <out>/results.json and
// <out>/report.html (side by side, per meeting) - keep them local, they contain meeting content.
import fs from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { analyzeTranscript, analysisCostUsd } from "../api/lib/process.js";
import { sb } from "../api/lib/supa.js";

const arg = (name, dflt) => { const i = process.argv.indexOf("--" + name); return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : dflt; };
const N = Math.max(1, Math.min(40, Number(arg("n", 12)) || 12));
const EFFORT = arg("effort", "medium");
const OUT = path.resolve(arg("out", "ab-out"));
const SPEND = process.argv.includes("--confirm-spend");
const JUDGE = "claude-sonnet-5-5";

// Pick a spread of lengths (short, medium, long) from the most recent finished reports.
async function pickMeetings() {
  const rows = await sb("reports?select=meeting_id,created_at&transcript=not.is.null&order=created_at.desc&limit=120");
  const out = [];
  for (const r of rows || []) {
    if (out.length >= N * 3) break;
    const [rep] = await sb(`reports?meeting_id=eq.${encodeURIComponent(r.meeting_id)}&select=transcript`);
    const [m] = await sb(`meetings?id=eq.${encodeURIComponent(r.meeting_id)}&select=id,title,participants,duration_min`);
    const text = rep && rep.transcript;
    if (!m || typeof text !== "string" || text.length < 1500) continue;
    out.push({ id: m.id, title: m.title || "", names: Array.isArray(m.participants) ? m.participants.filter((x) => typeof x === "string") : [], durationMin: m.duration_min || null, text });
  }
  out.sort((a, b) => a.text.length - b.text.length);
  if (out.length <= N) return out;
  return Array.from({ length: N }, (_, i) => out[Math.round(i * (out.length - 1) / (N - 1 || 1))]);
}

// Rough estimate: ~3.2 characters per Sonnet 5.5 token, report ~7K output tokens, judge reads both reports.
function estimate(list) {
  let usd = 0;
  for (const m of list) {
    const t = Math.ceil(m.text.length / 3.2) + 4000;
    usd += analysisCostUsd("claude-sonnet-5-5", { input_tokens: t, output_tokens: 7000 });
    usd += analysisCostUsd("claude-haiku-5-5", { input_tokens: t, output_tokens: 12000 });
    usd += analysisCostUsd(JUDGE, { input_tokens: t + 18000, output_tokens: 2000 });
  }
  return usd;
}

// Deterministic checks a report must pass regardless of who wrote it.
function checks(r) {
  const s = JSON.stringify(r);
  const summary = String(r.summary || "");
  return {
    summaryWords: summary.split(/\s+/).filter(Boolean).length,
    summaryParagraphs: summary.split(/\n\s*\n/).filter((p) => p.trim()).length,
    actionItems: (r.actionItems || []).length,
    chapters: (r.chapters || []).length,
    highlights: (r.highlights || []).length,
    pitchSpeakers: ((r.pitchAnalysis || {}).speakers || []).length,
    emDashes: (s.match(/[—–]/g) || []).length,
    emails: (s.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) || []).length,
    rawSpeakerLabels: (summary.match(/\bSpeaker [A-Z]\b/g) || []).length,
    badTimestamps: [...(r.chapters || []), ...(r.highlights || [])].filter((x) => x && x.t && !/^\d{1,2}:\d{2}(:\d{2})?$/.test(x.t)).length,
  };
}

// Structured outputs reject minimum/maximum on integers: the range goes in the description and is clamped below.
const SCORE = { type: "integer", description: "score from 1 (bad) to 10 (excellent)" };
const SIDE = { type: "object", additionalProperties: false, required: ["accuracy", "completeness", "summary", "actionItems", "speakers", "coaching", "overall", "errors"],
  properties: { accuracy: SCORE, completeness: SCORE, summary: SCORE, actionItems: SCORE, speakers: SCORE, coaching: SCORE, overall: SCORE, errors: { type: "array", items: { type: "string" } } } };
const VERDICT = { type: "object", additionalProperties: false, required: ["A", "B", "winner", "reason"],
  properties: { A: SIDE, B: SIDE, winner: { type: "string", enum: ["A", "B", "tie"] }, reason: { type: "string" } } };

const JUDGE_SYSTEM = "You grade two meeting reports (A and B) written from the same transcript. You do not know who wrote them. " +
  "Score each 1-10 on: accuracy (every fact, name, number and decision is supported by the transcript; invented content is a severe error), " +
  "completeness (the important threads, decisions and commitments are all there), summary (a reader who missed the meeting fully understands it), " +
  "actionItems (right owners, tasks and dates, nothing invented, nothing important missing), speakers (real names used correctly, no raw 'Speaker X' labels in prose), " +
  "coaching (specific, evidence-based, useful pitch and coaching feedback), and overall (would a paying customer be equally happy with it). " +
  "List concrete errors (invented facts, wrong owner, wrong language, missing decision). Length is not quality: do not reward verbosity. " +
  "winner = tie when a customer would not notice a meaningful difference.";

async function judge(client, m, a, b) {
  const user = `Transcript:\n${m.text.slice(0, 400000)}\n\n=== REPORT A ===\n${JSON.stringify(a)}\n\n=== REPORT B ===\n${JSON.stringify(b)}`;
  const resp = await client.messages.create({
    model: JUDGE, max_tokens: 6000,
    system: [{ type: "text", text: JUDGE_SYSTEM, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: user }],
    output_config: { effort: "medium", format: { type: "json_schema", schema: VERDICT } },
  });
  const text = (resp.content || []).filter((x) => x.type === "text").map((x) => x.text).join("");
  const verdict = JSON.parse(text);
  const clamp = (side) => { for (const k of Object.keys(side)) if (typeof side[k] === "number") side[k] = Math.max(1, Math.min(10, Math.round(side[k]))); };
  clamp(verdict.A); clamp(verdict.B);
  return { verdict, costUsd: analysisCostUsd(JUDGE, resp.usage) };
}

function cached(name, m, make) {
  const file = path.join(OUT, "cache", `${m.id}-${name}.json`);
  if (fs.existsSync(file)) return Promise.resolve(JSON.parse(fs.readFileSync(file, "utf8")));
  return make().then((x) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(x)); return x; });
}

async function runModel(model, m) {
  if (model) process.env.ANALYSIS_MODEL = model; else delete process.env.ANALYSIS_MODEL;
  process.env.ANALYSIS_EFFORT = EFFORT;
  const t0 = Date.now();
  const r = await analyzeTranscript(m.text, m.title, m.names, { timeoutMs: 240000 });
  return { report: { ...r }, model: r.model, costUsd: r.costUsd || 0, ms: Date.now() - t0 };
}

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
function side(label, x) {
  const r = x.report;
  return `<td><h4>${esc(label)} - ${esc(x.model)} - US$${x.costUsd.toFixed(4)} - ${(x.ms / 1000).toFixed(0)} s</h4>` +
    `<p>${esc(r.summary).replace(/\n\s*\n/g, "</p><p>")}</p><b>Action items</b><ul>${(r.actionItems || []).map((i) => `<li>${esc(i.owner)}: ${esc(i.task)} ${esc(i.due)}</li>`).join("")}</ul>` +
    `<b>Chapters</b><ul>${(r.chapters || []).map((c) => `<li>${esc(c.t)} ${esc(c.title)}</li>`).join("")}</ul></td>`;
}

async function main() {
  const list = await pickMeetings();
  if (!list.length) { console.log("No stored transcripts found."); return; }
  const est = estimate(list);
  console.log(`Meetings: ${list.length} (lengths ${list.map((m) => Math.round(m.text.length / 1000) + "k").join(", ")} chars)`);
  console.log(`Estimated spend: about US$${est.toFixed(2)} (Sonnet report + Haiku report + judge, each meeting)`);
  if (!SPEND) { console.log("Dry run. Add --confirm-spend to run it."); return; }

  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 300000, maxRetries: 2 });
  fs.mkdirSync(OUT, { recursive: true });
  const results = [];
  for (const [i, m] of list.entries()) {
    try {
      const sonnet = await cached("sonnet", m, () => runModel(null, m));
      const haiku = await cached(`haiku-${EFFORT}`, m, () => runModel("claude-haiku-5-5", m));
      const haikuIsA = Math.random() < 0.5;
      const { verdict, costUsd } = await judge(client, m, haikuIsA ? haiku.report : sonnet.report, haikuIsA ? sonnet.report : haiku.report);
      const h = haikuIsA ? verdict.A : verdict.B, s = haikuIsA ? verdict.B : verdict.A;
      const winner = verdict.winner === "tie" ? "tie" : (verdict.winner === "A") === haikuIsA ? "haiku" : "sonnet";
      results.push({ id: m.id, title: m.title, chars: m.text.length, sonnet: { ...sonnet, checks: checks(sonnet.report), grade: s }, haiku: { ...haiku, checks: checks(haiku.report), grade: h }, winner, reason: verdict.reason, judgeCostUsd: costUsd });
      console.log(`${i + 1}/${list.length} ${m.text.length} chars: sonnet ${s.overall} vs haiku ${h.overall} -> ${winner}`);
    } catch (e) {
      console.log(`${i + 1}/${list.length} failed: ${e.message}`);
      results.push({ id: m.id, error: String(e.message || e) });
      // A rejected request (400) fails the same way on every meeting: stop instead of paying for the rest.
      if (e && (e.status === 400 || /400/.test(String(e.message)))) { console.log("Stopping: the request itself is invalid."); break; }
    }
    fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
  }

  const ok = results.filter((r) => !r.error);
  const avg = (f) => ok.length ? ok.reduce((s, r) => s + f(r), 0) / ok.length : 0;
  const dims = ["accuracy", "completeness", "summary", "actionItems", "speakers", "coaching", "overall"];
  const summary = {
    meetings: ok.length, failed: results.length - ok.length,
    wins: { haiku: ok.filter((r) => r.winner === "haiku").length, sonnet: ok.filter((r) => r.winner === "sonnet").length, tie: ok.filter((r) => r.winner === "tie").length },
    sonnet: Object.fromEntries(dims.map((d) => [d, +avg((r) => r.sonnet.grade[d]).toFixed(2)])),
    haiku: Object.fromEntries(dims.map((d) => [d, +avg((r) => r.haiku.grade[d]).toFixed(2)])),
    // Haiku runs that had to be redone on Sonnet (unusable answer): they cost both models.
    haikuFallbacks: ok.filter((r) => r.haiku.model !== "claude-haiku-5-5").length,
    worstHaikuAccuracy: ok.length ? Math.min(...ok.map((r) => r.haiku.grade.accuracy)) : null,
    costPerMeeting: { sonnet: +avg((r) => r.sonnet.costUsd).toFixed(4), haiku: +avg((r) => r.haiku.costUsd).toFixed(4) },
    secondsPerMeeting: { sonnet: Math.round(avg((r) => r.sonnet.ms) / 1000), haiku: Math.round(avg((r) => r.haiku.ms) / 1000) },
    spentUsd: +results.reduce((s, r) => s + (r.error ? 0 : r.sonnet.costUsd + r.haiku.costUsd + r.judgeCostUsd), 0).toFixed(2),
  };
  // Go/no-go rule (conservative; the judge is a Sonnet model, so any bias favours today's reports):
  summary.pass = ok.length >= Math.min(8, list.length) && summary.haiku.overall >= summary.sonnet.overall - 0.3 &&
    summary.haiku.accuracy >= summary.sonnet.accuracy - 0.3 && summary.worstHaikuAccuracy >= 7 &&
    summary.wins.haiku + summary.wins.tie >= summary.wins.sonnet && summary.haikuFallbacks <= Math.floor(ok.length / 10);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ summary, results }, null, 2));
  const html = `<!doctype html><meta charset="utf-8"><title>A/B informe</title><style>body{font:14px system-ui;margin:24px}td{vertical-align:top;width:50%;padding:8px;border-top:1px solid #ccc}</style>` +
    `<h2>Sonnet 5.5 vs Haiku 5.5</h2><pre>${esc(JSON.stringify(summary, null, 2))}</pre>` +
    ok.map((r) => `<h3>${esc(r.title)} - ganador: ${esc(r.winner)}</h3><p>${esc(r.reason)}</p><table><tr>${side("Sonnet", r.sonnet)}${side("Haiku", r.haiku)}</tr></table>`).join("");
  fs.writeFileSync(path.join(OUT, "report.html"), html);
  console.log(JSON.stringify(summary, null, 2));
  console.log(`Wrote ${path.join(OUT, "report.html")}`);
}

main().catch((e) => { console.error(e.message || e); process.exit(1); });
