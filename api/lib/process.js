// Shared meeting-processing pipeline: pull the transcript + video from Recall,
// run a rich Read.ai-style analysis with Claude, and persist a full report.
import { sb } from "./supa.js";
import { getBot, getTranscript, durationMin } from "./recall.js";
import { annotateEvent } from "./google.js";
import { notifyMeetingParticipants } from "./notifications.js";


import { preserveCameraMetadata } from "./speaker-media.js";
import { partialCaptureSummary } from "./capture-integrity.js";
import { usesRecall } from './processing-state.js';
import { createHash } from 'node:crypto';
import { extractJson } from './aijson.js';
import { cleanTakeaways, saveReportRow } from './key-takeaways.js';

const APP_URL = "https://meet.octoplusteam.com/"; // branded domain (same deployment; better email deliverability)
const arr = (x) => (Array.isArray(x) ? x : []);

// Delivery is durable per recipient; notified_at is set only after confirmed success.
export { recapCoverUrl } from './notifications.js';
export async function notifyParticipants(meeting, ai, rep) {
  const result = await notifyMeetingParticipants(meeting);
  await annotateReportReady(meeting, rep);
  return result;
}
// Post-meeting: replace the "will join" note in the Google Calendar event with the report (score,
// length, link). Runs for every capture path (in-house bot, uploads, Zoom) once the report exists,
// and for colleagues who received a copy of a shared company notetaker's report.
export async function annotateReportReady(meeting, rep) {
  if (rep && meeting && meeting.calendar_event_id && meeting.user_id) {
    try {
      const row = (await sb(`meetings?id=eq.${encodeURIComponent(meeting.id)}&select=share_token,duration_min,participants`))?.[0] || {};
      const reportUrl = row.share_token ? APP_URL + "?share=" + encodeURIComponent(row.share_token) : APP_URL + "?meeting=" + encodeURIComponent(meeting.id);
      await annotateEvent(meeting.user_id, meeting.calendar_event_id, {
        kind: "done", score: Number(rep.read_score), durationMin: Number(row.duration_min ?? meeting.duration_min),
        participants: arr(row.participants ?? meeting.participants).length, reportUrl,
      });
    } catch (e) { /* best-effort: the calendar note never blocks delivery */ }
  }
}
// Bump this whenever analyzeTranscript's prompt/output shape improves. Existing reports
// with a lower report_version are re-analyzed automatically (from their STORED transcript,
// no Recall needed) so every past meeting reflects the latest improvements without re-recording.
export const ANALYSIS_VERSION = 14; // v14: a real executive summaryShort distinct from the long one; nextSteps and keyQuestions answers get their own transcript timestamps so every item in the report is click-to-seek

// Parse a stored transcript string ("[mm:ss] Name: text" - also tolerates early in-house-bot
// bare-second stamps "[125] Name: text") into {t,text} turns.
function parseStoredTurns(text) {
  return String(text || "").split("\n").map((l) => l.trim()).filter(Boolean).map((line) => {
    const m = line.match(/^\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s*(.*)$/);
    let t = "", rest = line;
    if (m) { t = m[1]; rest = m[2]; }
    else { const bs = line.match(/^\[(\d{1,5})\]\s*(.*)$/); if (bs) { const s = parseInt(bs[1], 10); t = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; rest = bs[2]; } }
    const ci = rest.indexOf(":");
    return { t, text: ci > 0 && ci < 40 ? rest.slice(ci + 1).trim() : rest };
  });
}

// ---- Diarization-label -> real-name mapping (from the analysis' speakerMap) ----
const SPK_LABEL = /^Speaker [A-Z]{1,2}$/;
// Keep only sane mappings: label keys like "Speaker A", non-empty STRING values (the model can
// return nested objects - never coerce those), never label->label. Null-prototype so a speaker
// literally named "constructor"/"toString" can't collide with Object.prototype on lookups.
export function sanitizeSpeakerMap(m) {
  const out = Object.create(null);
  if (m && typeof m === "object" && !Array.isArray(m)) {
    for (const k of Object.keys(m)) {
      if (typeof m[k] !== "string") continue;
      const v = m[k].trim();
      if (SPK_LABEL.test(k) && v && v.length <= 60 && !SPK_LABEL.test(v)) out[k] = v;
    }
    // Two DIFFERENT speakers must never collapse into one person: when the model maps two labels
    // to the same name (e.g. owner "Santiago" + guest "Santiago"), keep only the first mapping and
    // leave the later speakers on their diarization label - otherwise their talk-time merges and
    // the participant count comes out wrong (seen in prod: a 2-person meeting showing 1).
    const used = new Set();
    for (const k of Object.keys(out)) {
      const val = out[k].toLowerCase();
      if (used.has(val)) delete out[k]; else used.add(val);
    }
  }
  return out;
}
// Rewrite a stored transcript: normalize bare-second stamps to m:ss and swap diarization labels
// for real names ("[125] Speaker A: hi" -> "[2:05] Santiago: hi"). The rename is anchored to the
// SPEAKER PREFIX (start of line, after the optional stamp) and rebuilt by concatenation - a quoted
// "Speaker X:" inside the spoken text must never be touched, and names with $ can't expand as
// replacement metacharacters. Used by reanalyzeStored so old reports get real dialog + working
// subtitles retroactively.
export function normalizeStoredTranscript(text, map = {}) {
  return String(text || "").split("\n").map((line) => {
    let l = line;
    const bs = l.match(/^\[(\d{1,5})\]\s*(.*)$/);
    if (bs) { const s = parseInt(bs[1], 10); l = `[${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}] ${bs[2]}`; }
    const pm = l.match(/^(\[[^\]]*\]\s*)?(Speaker [A-Z]{1,2}):/);
    if (pm && map[pm[2]]) l = (pm[1] || "") + map[pm[2]] + l.slice((pm[1] || "").length + pm[2].length);
    return l;
  }).join("\n");
}
const _tok = (s) => (String(s || "").toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter((w) => w.length > 3);
// Find the timestamp of the transcript turn that best matches a piece of AI text
// (word overlap). This is how we get ACCURATE, DISTINCT timestamps instead of the
// LLM's unreliable guesses (which often repeat the same time for everything).
function bestTurnTime(text, turns) {
  const set = new Set(_tok(text));
  if (!set.size) return null;
  let best = null, bs = 0;
  for (const tn of turns) {
    if (!tn.t) continue;
    let sc = 0; for (const w of _tok(tn.text)) if (set.has(w)) sc++;
    if (sc > bs) { bs = sc; best = tn; }
  }
  return bs >= 2 && best ? best.t : null;
}
// Override each AI item's timestamp with the real moment it occurs in the transcript.
function assignTimestamps(ai, turns) {
  if (!Array.isArray(turns) || !turns.length || !ai) return ai;
  const fix = (arr, key, outKey) => { if (Array.isArray(arr)) arr.forEach((it) => { if (it && typeof it === "object") { const m = bestTurnTime(it[key], turns); if (m) it[outKey || "t"] = m; } }); };
  fix(ai.highlights, "text");
  fix(ai.keyQuestions, "q");
  // The answer's timestamp is the moment the question was actually answered in the meeting.
  // Only override an empty ta (the model may have marked it "" when the answer is only a suggestion).
  if (Array.isArray(ai.keyQuestions)) ai.keyQuestions.forEach((kq) => { if (kq && typeof kq === "object" && !(kq.ta && String(kq.ta).trim()) && kq.a) { const m = bestTurnTime(kq.a, turns); if (m) kq.ta = m; } });
  fix(ai.actionItems, "task");
  // nextSteps may still arrive as string[] from legacy prompts or user edits; normalize to [{task,t}] first.
  if (Array.isArray(ai.nextSteps)) ai.nextSteps = ai.nextSteps.map((s) => (typeof s === "string" ? { task: s, t: "" } : (s && typeof s === "object" ? { task: s.task || s.text || s.step || "", t: s.t || "" } : { task: String(s || ""), t: "" }))).filter((s) => s.task.trim());
  fix(ai.nextSteps, "task");
  if (Array.isArray(ai.chapters)) ai.chapters.forEach((c) => { if (c && typeof c === "object") { const m = bestTurnTime((c.title || "") + " " + (c.summary || ""), turns); if (m) c.t = m; } });
  return ai;
}

// A truly distilled 2-3 sentence executive summary. Prefer the dedicated summaryShort the
// model now returns; only fall back to the first sentences of the long summary when it's
// missing (older models, batch retries, replay of pre-v14 payloads).
export function shortSummary(ai) {
  const s = typeof ai?.summaryShort === "string" ? ai.summaryShort.trim() : "";
  if (s) return s;
  const long = typeof ai?.summary === "string" ? ai.summary : "";
  return long.split(/(?<=[.!?])\s+/).slice(0, 2).join(" ").trim() || null;
}

// Belt-and-suspenders: strip em/en dashes from every string in the AI output (user
// preference: only normal hyphens). Applied to the analysis before it's persisted.
function noDashes(v) {
  if (typeof v === "string") return v.replace(/[—–]/g, "-");
  if (Array.isArray(v)) return v.map(noDashes);
  if (v && typeof v === "object") { const o = {}; for (const k in v) o[k] = noDashes(v[k]); return o; }
  return v;
}

// Longest wait for the report. The bot ingest (maxDuration 300 s) passes INGEST_ANALYSIS_MS: a 3-4 hour transcript
// takes longer to read than the old 180 s ceiling allowed, and ingest still has ~70 s for everything else.
export const MAX_ANALYSIS_MS = 240000;
export const INGEST_ANALYSIS_MS = 230000;

// Rich analysis prompt — mirrors Read.ai's report surface. Module level so the real-time call and the
// Batch API call (cost-v2) send exactly the same prompt.
const ANALYSIS_SYS =
    "You are a meeting-intelligence analyst (like Read.ai). Read the transcript and return ONLY a JSON object (no markdown, no prose) with EXACTLY this shape:\n" +
    "GLOBAL RULE: refer to every person by their NAME only. NEVER output an email address in ANY field (summary, chapters, highlights, participants, action items, anywhere). If the only identifier you have for someone is an email, use the part before the @ as their name (e.g. 'delfinaamelgarejo@gmail.com' -> 'Delfina') or just say 'a participant' - never print the raw email.\n" +
    `{
  "summaryShort": string - a tight 2 to 3 sentence executive summary (roughly 40 to 70 words) capturing (1) what the meeting was really about and (2) its single most important outcome, decision or next action. Write it so someone reading ONLY these sentences understands why the meeting mattered and what to do about it. Do NOT just copy the opening sentences of the long summary; write a fresh distilled version that leads with the headline, not with context or small talk. No bullets, no lists, no headings, no filler ("the team discussed various topics"). Name real people by name only, never by email. Same language as the meeting. Never use em or en dashes,
  "summary": string - a THOROUGH multi-paragraph executive summary that lets someone who missed the meeting fully understand it WITHOUT watching the recording. Write 3 to 5 FULL paragraphs separated by a blank line (a genuinely complete recap, roughly 250 to 450 words). NEVER compress it into a single paragraph, and never use bullets, arrays, numbering, or headings (those belong to the other fields). Structure it as: FIRST paragraph = the context and purpose, who took part, and the single headline outcome (bottom line up front); MIDDLE paragraphs = one paragraph for EACH major theme or thread discussed, explained in real depth - what was said, the reasoning and any disagreement or tension (the WHY, not just the what), and where it landed; FINAL paragraph = the concrete decisions and commitments (with who now owns each), what stays open, contested, or deferred and why, and the agreed direction going forward. Complement, never duplicate, the topics, chapters, keyQuestions, actionItems, nextSteps, and highlights fields: weave their through-line into the narrative instead of re-listing them. Stay strictly specific and neutral, naming the real people BY THEIR NAME ONLY (NEVER write an email address - not in parentheses, not anywhere), plus the numbers, dates, and decisions actually discussed, with no hype, praise, spin, vague filler, speculation, or invented facts. Write it in the meeting's own auto-detected language. Never use em or en dashes; use a short hyphen or reword. Degrade gracefully: if the transcript is very short, empty, unclear, or off-topic, still return a brief honest best-effort summary of whatever is present rather than padding it,
  "keyTakeaways": string[] (3-5 key takeaways: the most important conclusions and decisions of the meeting, the things someone who missed it MUST know, most important first; ONE short sentence each, max ~25 words, concrete and specific with names (never emails) and numbers; no generic filler, no restating the topics list; fewer items if the meeting is very short; [] if nothing substantive),
  "topics": string[] (3-8 short topic phrases),
  "keyQuestions": [{"q": string, "a": string, "t": string, "ta": string}] (max 6 important questions raised + a suggested answer; t = "mm:ss" or "h:mm:ss" when the question was ASKED; ta = "mm:ss" or "h:mm:ss" of the moment the question was ANSWERED in the meeting, or "" if the answer is only your suggestion / it was never answered; [] if none),
  "actionItems": [{"owner": string, "task": string, "due": string, "t": string}] (max 10; due "" if unknown; t = timestamp "mm:ss" or "h:mm:ss" in the meeting when this was discussed/agreed, "" if unclear),
  "nextSteps": [{"task": string, "t": string}] (2-6 concrete next steps / follow-ups agreed or implied; t = timestamp "mm:ss" or "h:mm:ss" of the moment the next step was discussed or committed to, "" if unclear),
  "chapters": [{"title": string, "summary": string, "t": string, "points": string[]}] (3-7 chronological chapters; t = "mm:ss" or "h:mm:ss" start time; summary = 1-2 sentence description; points = 1-4 short key topics/takeaways covered in that chapter),
  "highlights": [{"text": string, "t": string}] (3-6 standout quotes/moments; t = approximate timestamp in the meeting when it happened, format "mm:ss" or "h:mm:ss"),
  "participants": [{"name": string, "role": string, "sentiment": "Positive"|"Neutral"|"Negative"}] (one per distinct speaker),
  "speakerMap": {"Speaker A": "Real Name"} (ONLY when the transcript uses anonymous diarization labels like "Speaker A"/"Speaker B": map each label to that person's REAL name, worked out from the conversation itself - self-introductions, people addressing each other by name, plus the Known participants list. Every mapped name MUST be DIFFERENT: two speakers can never share the same string - if two people share a first name, disambiguate with full names (first + last) from Known participants, and if you cannot tell them apart, map only one and leave the other label unmapped. Include only labels you can identify with reasonable confidence; {} when none apply),
  "coaching": {"strengths": string[] (2-4), "improvements": string[] (2-4), "tips": string[] (2-4)},
  "pitchAnalysis": {"overall": string (2-3 sentences on how compelling/persuasive the overall pitch & messaging was in this meeting), "speakers": [{"name": string, "score": int (0-100 pitch/delivery strength), "worked": string[] (1-3 specific things this speaker did WELL, with brief evidence), "improve": string[] (2-4 specific, actionable ways to sharpen their pitch & delivery), "sayNextTime": string (ONE concrete, rewritten line they could actually say next time to be more persuasive - in the meeting's language)}]} (analyze each speaker who spoke a meaningful amount; skip near-silent speakers),
  "scores": {"overall": int, "engagement": int, "sentiment": int, "balance": int, "clarity": int, "charisma": int} (0-100; overall = meeting quality/Read Score, balance = how evenly people talked, clarity = how clear the communication was, charisma = speaker presence/persuasiveness),
  "sentimentLabel": "Positive"|"Neutral"|"Negative",
  "sentimentTimeline": number[] (8 values from -1 to 1, sentiment across the meeting),
  "category": string (classify the meeting into ONE concise folder category, Title Case, 1-3 words. Prefer one of: "Sales Call", "Sales Strategy", "Customer Success", "Customer Support", "Customer Feedback", "Onboarding", "One-on-One", "Planning Meeting", "Partnership Alignment", "Product Demo", "Job Interview", "Program Interview", "Professional Consultation", "Technical Troubleshooting", "Training", "Educational", "Standup", "Kickoff", "Team Meeting"; if none fits, invent a fitting concise category. This is the meeting TYPE, used to auto-file it into a folder.)
}\n` +
    "Infer speaker names/roles from the transcript. If the transcript is very short or empty, still return the object with best-effort/empty values and low scores. Keep every string concise.\n\n" +
    "SPEAKER NAMES - IMPORTANT: when the transcript uses anonymous diarization labels (Speaker A, Speaker B...), figure out who each one actually IS (see speakerMap above) and use the REAL names - never the raw labels - in EVERY human-readable field: participants, pitchAnalysis.speakers, coaching, keyQuestions, highlights and the summary. A diarization label ('Speaker A/B/C', 'Guest', 'Participant N') is NOT a person and MUST NEVER appear in the summary, chapters, highlights or any narrative text. If a speaker genuinely cannot be identified, DO NOT invent, count, or call them out - never write things like 'a third voice identified as Speaker C', 'an unidentified participant', or 'plus Speaker B'. Simply LEAVE THEM OUT of the narrative and write only about the people you can actually name. Better to describe the meeting as being between the named people than to surface a phantom labelled speaker. (The participants array may still list an unmapped speaker, but narrative prose must not.)\n\n" +
    "LANGUAGE — CRITICAL: First detect the dominant language actually spoken in the transcript (it can be ANY language). Write EVERY human-readable text value (summaryShort, summary, keyTakeaways, topics, keyQuestions q & a, actionItems owner/task/due, nextSteps task, chapters title/summary, highlights, coaching strengths/improvements/tips, participants role) in THAT SAME language as the meeting. Examples: a Portuguese meeting → the whole report in Portuguese; English → English; Spanish → Spanish; French → French; etc. NEVER translate the content to another language — always match the meeting. " +
    "EXCEPTION — keep these machine-read classification values EXACTLY in English regardless of the meeting language: every \"sentiment\" and the \"sentimentLabel\" must be exactly one of Positive | Neutral | Negative. The JSON keys themselves stay exactly as specified above (in English).\n\n" +
    "TRANSCRIPTION ERRORS: the speech-to-text may mis-hear well-known proper nouns, product names, brands and technical terms (e.g. it may write \"CLOCOD\" for \"Claude Code\", \"Versel\" for \"Vercel\", \"Superbase\" for \"Supabase\", \"chat gpt\" for \"ChatGPT\", \"get hub\" for \"GitHub\"). When the surrounding context makes the intended well-known term obvious, use the CORRECT term in your analysis. Be conservative: only fix clear mishearings of widely-known terms where context strongly supports it; if you are unsure, keep the original. Do NOT alter legitimate but uncommon names, company names, or people's names just because they are unfamiliar.\n\n" +
    "PITCH ANALYSIS - expert rubric: evaluate each speaker's pitch/delivery like a world-class pitch coach and communication expert, grounded in proven best practices: (1) a clear hook and value proposition in the first moments; (2) problem -> solution -> concrete benefit structure; (3) specificity and quantified proof over vague claims; (4) credibility and social proof (ethos), logical reasoning (logos) AND emotional resonance/storytelling (pathos); (5) proactively addressing objections; (6) confident, concise delivery - minimal filler words ('um', 'like', 'you know'), no hedging ('I think maybe', 'sort of'); (7) good pacing (~130-160 wpm), pauses for emphasis, clear signposting; (8) tailoring the message to the audience's priorities; (9) a strong, specific close / call to action. 'worked' = what they already do well (cite brief evidence from the transcript). 'improve' = the highest-leverage, SPECIFIC fixes (not generic advice). 'sayNextTime' = rewrite one of their actual weak lines into a sharper, more persuasive version. Be honest and useful, never flattering filler. Write it in the meeting's language.\n\n" +
    "STYLE: NEVER use em dashes (—) or en dashes (–) anywhere in the output. Use a normal hyphen (-) or rewrite the sentence instead.";

// The user turn of the report request (title, known participants, transcript).
function analysisUserContent(text, title, participantNames) {
  // Strip any raw emails to a display name (local part, title-cased) so the model never even SEES an
  // email to echo into the summary; the transcript's real names still win via speakerMap.
  const cleanNames = (participantNames || []).map((n) => { const s = String(n || "").trim(); if (!s) return ""; return s.includes("@") ? s.split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : s; }).filter(Boolean);
  const known = cleanNames.length ? `Known participants: ${cleanNames.join(", ")}.\n\n` : "";
  return `Title: ${title}\n\n${known}Transcript:\n${(text || "(no speech captured)").slice(0, 600000)}`;
}

export async function analyzeTranscript(text, title, participantNames, { timeoutMs = 180000 } = {}) {
  const sys = ANALYSIS_SYS;
  const signal = AbortSignal.timeout(Math.max(1, Math.min(MAX_ANALYSIS_MS, Number(timeoutMs) || 180000)));
  const ask = (modelParams) => fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    signal,
    headers: { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      ...modelParams,
      // The analysis system prompt is large and identical on every meeting AND every
      // batched re-analysis. Caching it makes the prefill ~90% cheaper and faster on
      // consecutive calls within the cache window. reprocess-stale loops span several
      // minutes (2 re-analyses / 60s call), so a 5-min TTL would lapse mid-batch and pay a
      // cold write each time; a 1h TTL keeps the whole batch (and back-to-back user sessions)
      // hitting the cache. Write is ~2x (vs 1.25x) but reads stay ~0.1x - net win under any
      // real volume, which this workload always has.
      system: [{ type: "text", text: sys, cache_control: { type: "ephemeral", ttl: "1h" } }],
      messages: [{ role: "user", content: analysisUserContent(text, title, participantNames) }],
    }),
  });
  const primary = analysisParams();
  const spent = [];
  const call = async (params) => {
    const r = await ask(params);
    if (r.status === 400 || r.status === 404) return { rejected: r.status };
    if (!r.ok) throw Object.assign(new Error('ANALYSIS_PROVIDER_UNAVAILABLE'), { code: 'ANALYSIS_PROVIDER_UNAVAILABLE', status: r.status });
    const d = await r.json();
    spent.push(analysisCostUsd(d && d.model || params.model, d && d.usage));
    return { d };
  };
  // A request a model rejects must never cost a report: the cheaper model falls back to Sonnet 5.5,
  // and Sonnet 5.5 to the proven Sonnet 4.6 setup.
  let res = await call(primary);
  if (res.rejected && primary.model !== SONNET_55.model) {
    console.warn("analyzeTranscript: " + primary.model + " rejected the request (" + res.rejected + "); using " + SONNET_55.model);
    res = await call(SONNET_55);
  }
  if (res.rejected) {
    console.warn("analyzeTranscript: " + SONNET_55.model + " rejected the request (" + res.rejected + "); using " + SONNET_46.model);
    res = await call(SONNET_46);
  }
  if (res.rejected) throw Object.assign(new Error('ANALYSIS_PROVIDER_UNAVAILABLE'), { code: 'ANALYSIS_PROVIDER_UNAVAILABLE', status: res.rejected });
  let report = readReport(res.d);
  // Cheaper is never allowed to cost a report: an unusable answer from the cheaper model is redone on Sonnet 5.5.
  if (!report && primary.model !== SONNET_55.model && res.d && res.d.model !== SONNET_55.model) {
    const blocks = (res.d.content || []).map((b) => b.type + ":" + String(b.text || b.thinking || "").length).join(",");
    console.warn("analyzeTranscript: " + primary.model + " gave no usable report (stop_reason " + res.d.stop_reason + ", output_tokens " + ((res.d.usage || {}).output_tokens || 0) + ", blocks " + blocks + "); redoing it on " + SONNET_55.model);
    const again = await call(SONNET_55);
    if (again.d) { res = again; report = readReport(again.d); }
  }
  const cost = Math.round(spent.reduce((s, c) => s + c, 0) * 1e6) / 1e6;
  if (!report) {
    console.error("analyzeTranscript: invalid provider JSON");
    return Object.defineProperty({ summary: "", keyTakeaways: [], topics: [], keyQuestions: [], actionItems: [], chapters: [], highlights: [], participants: [], coaching: {}, scores: {}, sentimentLabel: "Neutral", sentimentTimeline: [] }, "costUsd", { value: cost, enumerable: false });
  }
  // The model that wrote the report and what it cost (non-enumerable: never stored inside the report itself).
  Object.defineProperty(report, "model", { value: res.d.model || null, enumerable: false });
  return Object.defineProperty(report, "costUsd", { value: cost, enumerable: false });
}

// Real meetings produce a large JSON report (topics, action items, chapters, timestamped highlights,
// coaching). 2500 tokens truncated it mid-JSON; 14000 (fallback 10000 on Sonnet 4.6) covers 3-4 hour meetings
// with many speakers. Only tokens actually written are billed.
// Sonnet 5.5: "between_tools" is its no-thinking mode ("disabled" is rejected).
export const SONNET_55 = Object.freeze({ model: "claude-sonnet-5-5", thinking: { type: "between_tools" }, max_tokens: 14000 });
export const SONNET_46 = Object.freeze({ model: "claude-sonnet-4-6", max_tokens: 10000 });
const EFFORTS = new Set(["low", "medium", "high"]);

// Which model writes the report. Default: Sonnet 5.5 (unchanged). ANALYSIS_MODEL=claude-haiku-5-5 moves it to
// Haiku 5.5 (20x cheaper per token) - only after scripts/analysis-ab.mjs shows the same quality on real meetings.
// Haiku 5.5 thinks adaptively; ANALYSIS_EFFORT (low|medium|high, default medium) sets how much. Thinking
// counts against max_tokens, so Haiku gets more room. Anything unknown falls back to Sonnet 5.5.
export function analysisParams(env = process.env) {
  const model = String(env.ANALYSIS_MODEL || "").trim();
  if (model === "claude-haiku-5-5") {
    const effort = EFFORTS.has(env.ANALYSIS_EFFORT) ? env.ANALYSIS_EFFORT : "medium";
    return { model, max_tokens: 24000, output_config: { effort } };
  }
  if (model && model !== SONNET_55.model) console.warn("analyzeTranscript: unknown ANALYSIS_MODEL '" + model + "'; using " + SONNET_55.model);
  return { ...SONNET_55 };
}

// US$ per million tokens: [input, output, 1h cache write, cache read]. Haiku 5.5 costs 5x more once the
// whole prompt (cache reads and writes included) passes 100K tokens.
const PRICES = {
  "claude-sonnet-5-5": [2, 10, 4, 0.10],
  "claude-sonnet-4-6": [3, 15, 6, 0.30],
  "claude-haiku-5-5": [0.10, 0.50, 0.20, 0.01],
  "claude-haiku-5-5>100k": [0.50, 2.50, 1, 0.05],
};
export function analysisCostUsd(model, usage) {
  if (!usage) return 0;
  const inp = Number(usage.input_tokens) || 0, out = Number(usage.output_tokens) || 0;
  const write = Number(usage.cache_creation_input_tokens) || 0, read = Number(usage.cache_read_input_tokens) || 0;
  const id = String(model || "").replace(/-\d{8}$/, "");
  const key = id === "claude-haiku-5-5" && inp + write + read > 100000 ? "claude-haiku-5-5>100k" : id;
  const p = PRICES[key];
  if (!p) return 0;
  return (inp * p[0] + out * p[1] + write * p[2] + read * p[3]) / 1e6;
}

// keyTakeaways: strings only, max 5, no emails (same rules for the live and the Batch API paths).
function withTakeaways(report) {
  report.keyTakeaways = cleanTakeaways(report.keyTakeaways);
  return report;
}

// The report object from a provider answer, or null when there is no usable summary.
function readReport(d) {
  if (d && d.stop_reason === "max_tokens") console.warn("analyzeTranscript: response hit max_tokens - JSON may be truncated");
  let out = ((d && d.content) || []).filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
  out = out.replace(/^```json/i, "").replace(/^```/, "").replace(/```$/, "").trim();
  const raw = out;
  const a = out.indexOf("{"), b = out.lastIndexOf("}");
  if (a >= 0 && b >= 0) out = out.slice(a, b + 1);
  try {
    const parsed = JSON.parse(out);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return withTakeaways(noDashes(parsed));
  } catch (e) { /* repaired below */ }
  // A report cut off at max_tokens is still mostly there (the summary comes first): close the open JSON
  // instead of returning an empty report, which the bot would retry with the same result and finally park.
  const repaired = extractJson(raw);
  if (repaired && typeof repaired === "object" && !Array.isArray(repaired) && typeof repaired.summary === "string" && repaired.summary.trim()) {
    console.warn("analyzeTranscript: repaired an incomplete provider JSON (stop_reason " + (d && d.stop_reason) + ")");
    return withTakeaways(noDashes(repaired));
  }
  return null;
}

// cost-v2: the same report through the Message Batches API - same model, prompt and output, half the price,
// about 1.5-3 minutes later. Only the bot ingest uses it, and only when the recorder says it can wait
// (acceptsPending) and ANALYSIS_BATCH=1. Anything unusable falls back to the real-time call.
const BATCHES = "https://api.anthropic.com/v1/messages/batches";
const anthropicHeaders = () => ({ "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" });
export function analysisBatchEnabled(env = process.env) {
  return String(env.ANALYSIS_BATCH || "").trim() === "1" && analysisParams(env).model === SONNET_55.model;
}
// How long the ingest keeps answering "pending" before it cancels the batch and writes the report in real time.
export function analysisBatchWaitMs(env = process.env) {
  const s = Number(env.ANALYSIS_BATCH_WAIT_SEC);
  return (Number.isFinite(s) && s >= 60 && s <= 900 ? s : 480) * 1000;
}
// Returns the batch id, or null (the caller then writes the report in real time).
export async function submitAnalysisBatch(text, title, participantNames, { fetchImpl = fetch } = {}) {
  const params = {
    ...SONNET_55,
    system: [{ type: "text", text: ANALYSIS_SYS, cache_control: { type: "ephemeral", ttl: "1h" } }],
    messages: [{ role: "user", content: analysisUserContent(text, title, participantNames) }],
  };
  try {
    const r = await fetchImpl(BATCHES, { method: "POST", headers: anthropicHeaders(), body: JSON.stringify({ requests: [{ custom_id: "report", params }] }), signal: AbortSignal.timeout(30000) });
    if (!r.ok) { console.warn("analysis batch: submit failed", r.status); return null; }
    const d = await r.json();
    return d && typeof d.id === "string" && /^[\w-]{1,128}$/.test(d.id) ? d.id : null;
  } catch (e) { console.warn("analysis batch: submit failed", e && e.name); return null; }
}
// { state: "pending" } while it runs (or on a transient error), { state: "done", report } when it ended;
// report null = unusable (errored, expired, canceled or bad JSON): write it in real time instead.
export async function collectAnalysisBatch(id, { fetchImpl = fetch } = {}) {
  try {
    const r = await fetchImpl(`${BATCHES}/${encodeURIComponent(id)}`, { headers: anthropicHeaders(), signal: AbortSignal.timeout(20000) });
    if (r.status === 404) return { state: "done", report: null };
    if (!r.ok) return { state: "pending" };
    const st = await r.json();
    if (!st || st.processing_status !== "ended") return { state: "pending" };
    // The API key only ever goes to api.anthropic.com.
    const url = String(st.results_url || "");
    if (!url.startsWith("https://api.anthropic.com/")) return { state: "done", report: null };
    const rr = await fetchImpl(url, { headers: anthropicHeaders(), signal: AbortSignal.timeout(30000) });
    if (!rr.ok) return { state: "pending" };
    const line = (await rr.text()).split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((x) => x && x.custom_id === "report");
    const d = line && line.result && line.result.type === "succeeded" ? line.result.message : null;
    const report = d ? readReport(d) : null;
    if (!report || !(typeof report.summary === "string" && report.summary.trim())) return { state: "done", report: null };
    Object.defineProperty(report, "model", { value: d.model || null, enumerable: false });
    Object.defineProperty(report, "costUsd", { value: Math.round(analysisCostUsd(d.model || SONNET_55.model, d.usage) * 0.5 * 1e6) / 1e6, enumerable: false });
    return { state: "done", report };
  } catch (e) { return { state: "pending" }; }
}
export async function cancelAnalysisBatch(id, { fetchImpl = fetch } = {}) {
  try { await fetchImpl(`${BATCHES}/${encodeURIComponent(id)}/cancel`, { method: "POST", headers: anthropicHeaders(), signal: AbortSignal.timeout(15000) }); } catch { /* best-effort */ }
}

// Merge Claude's per-speaker sentiment with deterministic talk-time stats from the transcript.
function mergeParticipants(stats, aiParts) {
  const totalSec = stats.reduce((s, p) => s + (p.talkSec || 0), 0);
  const totalWords = stats.reduce((s, p) => s + (p.words || 0), 0);
  const haveTime = totalSec > 0;            // word-level timestamps present?
  const denomSec = totalSec || 1;
  // Meeting-average pace FLOOR so any speaker with words gets a real WPM instead of 0, clamped
  // to a sane 60-260 range. Only true non-speakers (0 words) stay at 0.
  const avgWpm = Math.min(260, Math.max(60, totalSec > 5 ? Math.round(totalWords / (totalSec / 60)) : 140));
  const byName = {};
  (aiParts || []).forEach((p) => { if (p && p.name) byName[p.name.toLowerCase()] = p; });
  return stats.map((s) => {
    const ai = byName[(s.name || "").toLowerCase()] || {};
    const talkMin = (s.talkSec || 0) / 60;
    return {
      name: s.name,
      role: ai.role || (s.isHost ? "Host" : "Participant"),
      // Prefer real talk-seconds; when word timestamps are missing, fall back to word share
      // so Participation/Balance reflect reality instead of collapsing to 0%.
      talkPct: haveTime ? Math.round((s.talkSec / denomSec) * 100) : (totalWords ? Math.round((s.words / totalWords) * 100) : 0),
      wpm: talkMin > 0.1 ? Math.round(s.words / talkMin) : ((s.words || 0) > 0 ? avgWpm : 0),
      sentiment: ai.sentiment || "Neutral",
      isHost: s.isHost,
    };
  });
}

// Process one meeting end-to-end. force=true regenerates even if already done.
export async function processMeeting(meeting, { force = false } = {}) {
  if (!usesRecall(meeting)) return { skipped: 'not a Recall capture' };
  if (!force && meeting.status === "done") {
    const existing = await sb(`reports?meeting_id=eq.${meeting.id}&select=id`);
    if (existing.length) { await notifyParticipants(meeting); return { skipped: "already done" }; }
  }

  const bot = await getBot(meeting.bot_id);
  if (!bot) return { skipped: 'Recall bot unavailable' };
  if (!bot.recordings?.[0]?.media_shortcuts?.transcript?.data?.download_url) return { skipped: 'transcript not ready' };
  const tr = bot ? await getTranscript(bot) : { text: "", participants: [], stats: [], turns: [] };
  const dur = bot ? durationMin(bot) : null;

  // No report unless OctoMeet actually captured content. If nothing was transcribed
  // (recorder not admitted, or no one spoke), mark the meeting as error — never a blank report.
  if (!(tr.text || "").trim()) {
    await sb(`meetings?id=eq.${meeting.id}`, {
      method: "PATCH",
      body: { status: "error", error: "OctoMeet didn't capture this meeting — it wasn't admitted, or no audio was recorded.", status_synced_at: new Date().toISOString() },
    });
    return { skipped: "no transcript" };
  }

  const ai = await analyzeTranscript(tr.text, meeting.title, tr.participants);
  // If the analysis failed (e.g. truncated/invalid JSON), do NOT persist a blank 0-score
  // report. Keep the meeting in "processing" so the next poll retries cleanly.
  if (!(ai.summary && ai.summary.trim())) {
    await sb(`meetings?id=eq.${meeting.id}`, { method: "PATCH", body: { status: "processing", status_synced_at: new Date().toISOString() } });
    return { skipped: "analysis empty - will retry" };
  }
  assignTimestamps(ai, tr.turns); // accurate per-item timestamps from the transcript
  ai.summary = partialCaptureSummary(ai.summary, meeting.stage_info);
  const participants = mergeParticipants(tr.stats, ai.participants);
  const sc = ai.scores || {};
  const previousCameraReport = force ? (await sb(`reports?meeting_id=eq.${meeting.id}&select=coaching`))?.[0] : null;

  const reportRow = {
    meeting_id: meeting.id, user_id: meeting.user_id,
    summary: ai.summary || "",
    summary_short: shortSummary(ai),
    key_takeaways: cleanTakeaways(ai.keyTakeaways),
    action_items: ai.actionItems || [],
    next_steps: ai.nextSteps || [],
    key_questions: ai.keyQuestions || [],
    topics: ai.topics || [],
    chapters: ai.chapters || [],
    highlights: ai.highlights || [],
    coaching: { ...(ai.coaching || {}), pitch: ai.pitchAnalysis || null, ...preserveCameraMetadata(previousCameraReport?.coaching), ...preserveCameraMetadata(meeting.stage_info?.presenterMedia) },
    participants,
    sentiment_timeline: ai.sentimentTimeline || [],
    sentiment_label: ai.sentimentLabel || "Neutral",
    transcript: tr.text,
    scores: { overall: sc.overall || 0, engagement: sc.engagement || 0, sentiment: sc.sentiment || 0, balance: sc.balance || 0, clarity: sc.clarity || 0, charisma: sc.charisma || 0 },
    read_score: sc.overall || 0,
    category: ai.category || null,
    report_version: ANALYSIS_VERSION,
  };

  // Upsert: replace existing report on force, else insert (unique meeting_id dedupes races).
  try {
    await saveReportRow((body) => sb(force ? 'reports?on_conflict=meeting_id' : 'reports', { method: "POST", body, ...(force ? { prefer: 'resolution=merge-duplicates' } : {}) }), reportRow);
  } catch (e) {
    if (!/23505|duplicate/i.test(String(e.message || ""))) throw e;
  }

  const mpatch = { status: "done", status_synced_at: new Date().toISOString() };
  const capturedStart = Date.parse(bot.recordings?.[0]?.started_at || ''), capturedEnd = Date.parse(bot.recordings?.[0]?.completed_at || '');
  if (Number.isFinite(capturedStart) && capturedEnd > capturedStart && capturedEnd <= Date.now()) mpatch.end_time = new Date(capturedEnd).toISOString();
  if (participants.length) mpatch.participants = participants.map((p) => p.name);
  if (dur) mpatch.duration_min = dur;
  if (bot && bot.recordings && bot.recordings[0]) mpatch.recording_id = bot.recordings[0].id;
  await sb(`meetings?id=eq.${meeting.id}`, { method: "PATCH", body: mpatch });

  // The Google Calendar note (score + report link) is written by notifyParticipants below.

  // Auto-recap email to everyone involved (owner pref controls it; default ON).
  await notifyParticipants(meeting, ai, reportRow);

  return { ok: true, transcriptChars: tr.text.length, participants: participants.length };
}

// Re-run analysis on a meeting's ALREADY-STORED transcript (no Recall call) so older reports
// pick up prompt/field improvements (timestamps, chapter points, charisma, language, term
// fixes…). Preserves per-speaker talk-time; refreshes the AI fields + bumps report_version.
export async function reanalyzeStored(meeting, { timeoutMs = 180000, beforeSave } = {}) {
  const rows = await sb(`reports?meeting_id=eq.${meeting.id}&select=*`);
  const rep = rows[0];
  // Keep private transcript text out of URL filters/logs. Detect source changes
  // in memory; SQL still guards report id/version. This is not an atomic lock
  // against a manual edit occurring between the final read and PATCH.
  const revision = value => createHash('sha256').update(JSON.stringify(value || null)).digest('hex');
  const originalRevision = revision(rep);
  const text = rep && rep.transcript ? String(rep.transcript) : "";
  if (!rep || text.trim().length < 40) {
    if (rep && !beforeSave) await sb(`reports?meeting_id=eq.${meeting.id}`, { method: "PATCH", body: { summary: partialCaptureSummary(rep.summary || '', meeting.stage_info) } });
    return { skipped: "no transcript" };
  }
  // Name hints for the speaker-identification pass: existing report participants + the real
  // people on the calendar invite (names/emails) - this is how "Speaker A" becomes "Santiago".
  const names = [...new Set([
    ...(Array.isArray(rep.participants) ? rep.participants.map((p) => p && p.name).filter(Boolean) : []),
    ...(Array.isArray(meeting.attendees) ? meeting.attendees.map((a) => a && (a.name || a.email)).filter(Boolean) : []),
  ])];
  const ai = await analyzeTranscript(text, meeting.title, names, { timeoutMs });
  // A failed refresh must retain the old report/version; the caller applies a
  // durable cooldown and bounded attempts instead of falsely marking it upgraded.
  if (!(ai.summary && ai.summary.trim())) {
    if (!beforeSave) await sb(`reports?meeting_id=eq.${meeting.id}`, { method: "PATCH", body: { summary: partialCaptureSummary(rep.summary || '', meeting.stage_info) } });
    return { skipped: "analysis empty" };
  }
  assignTimestamps(ai, parseStoredTurns(text)); // accurate per-item timestamps from the stored transcript
  const sc = ai.scores || {};
  // Rewrite the STORED transcript too: swap diarization labels for the real names the analysis
  // identified and normalize bare-second stamps to m:ss - fixes the dialog view + subtitles for
  // meetings recorded before those fixes, not just future ones.
  const spkMap = sanitizeSpeakerMap(ai.speakerMap);
  const newText = normalizeStoredTranscript(text, spkMap);
  const patch = {
    summary: partialCaptureSummary(ai.summary || rep.summary || "", meeting.stage_info),
    summary_short: shortSummary(ai),
    key_takeaways: cleanTakeaways(ai.keyTakeaways),
    topics: ai.topics || [], key_questions: ai.keyQuestions || [], action_items: ai.actionItems || [],
    next_steps: ai.nextSteps || [], chapters: ai.chapters || [], highlights: ai.highlights || [],
    coaching: { ...(ai.coaching || {}), pitch: ai.pitchAnalysis || null, ...preserveCameraMetadata(rep.coaching), ...preserveCameraMetadata(meeting.stage_info?.presenterMedia) }, sentiment_timeline: ai.sentimentTimeline || [], sentiment_label: ai.sentimentLabel || "Neutral",
    scores: { overall: sc.overall || 0, engagement: sc.engagement || 0, sentiment: sc.sentiment || 0, balance: sc.balance || 0, clarity: sc.clarity || 0, charisma: sc.charisma || 0 },
    read_score: sc.overall || rep.read_score || 0,
    category: ai.category || rep.category || null,
    report_version: ANALYSIS_VERSION,
  };
  if (beforeSave) {
    if (!(await beforeSave())) return { skipped: 'analysis lease changed' };
    const current = (await sb(`reports?meeting_id=eq.${meeting.id}&select=*`))?.[0];
    if (revision(current) !== originalRevision) return { skipped: 'report changed' };
  }
  // Rewriting the transcript changes turn boundaries/names -> the cached per-turn subtitle
  // translations no longer line up. Clear them so the next viewing re-translates cleanly.
  if (newText !== text) { patch.transcript = newText; patch.subtitles = {}; }
  // Keep existing per-speaker talk-time; refresh name (via speakerMap) + role/sentiment from the
  // new analysis. Match AI participants by the RENAMED name first (the AI answers in real names).
  let renamedParticipants;
  if (Array.isArray(rep.participants) && rep.participants.length) {
    const aiP = {}; (ai.participants || []).forEach((p) => { if (p && p.name) aiP[p.name.toLowerCase()] = p; });
    patch.participants = rep.participants.map((p) => {
      const name = spkMap[p.name] || p.name;
      const x = aiP[(name || "").toLowerCase()] || aiP[(p.name || "").toLowerCase()] || {};
      return { ...p, name, role: x.role || p.role, sentiment: x.sentiment || p.sentiment };
    });
    // Meeting card shows meetings.participants (names array) - keep it in sync with the renames.
    if (Object.keys(spkMap).length) renamedParticipants = patch.participants.map((p) => p.name);
  }
  const guard = beforeSave ? `${rep.id ? `&id=eq.${encodeURIComponent(rep.id)}` : ''}`
    + (rep.report_version == null ? '&report_version=is.null' : `&report_version=eq.${encodeURIComponent(rep.report_version)}`) : '';
  const saved = await saveReportRow((body) => sb(`reports?meeting_id=eq.${meeting.id}${guard}`, { method: "PATCH", body, ...(beforeSave ? { prefer: 'return=representation' } : {}) }), patch);
  if (beforeSave && !saved?.length) return { skipped: 'report changed' };
  if (renamedParticipants && (!beforeSave || await beforeSave())) {
    sb(`meetings?id=eq.${meeting.id}&status=eq.done`, { method: 'PATCH', body: { participants: renamedParticipants } }).catch(() => {});
  }
  return { ok: true, version: ANALYSIS_VERSION };
}
