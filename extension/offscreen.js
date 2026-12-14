// OctoMeet AI - offscreen recorder (MV3 offscreen document, reason USER_MEDIA).
// Records the Google Meet tab from the user's own Chrome, per DESIGN.md "Fase 1":
//   track "av":  tab video (fixed 1920x1080, <= 30 fps) + mixed audio (tab + microphone)
//   track "mic": microphone only (to know when the owner speaks)
// Parts (>= 5 MB or 30 s) are kept in IndexedDB until their presigned PUT to R2 succeeds.
// This document is the source of truth for a live recording: the service worker may be suspended at any
// time, so it only mirrors the state (storage.session + the "#recording" hash of this page's URL).
// Offscreen documents can only use chrome.runtime: app API calls go through the service worker (it owns
// the session token); the big part uploads go straight to R2 (host permission, no CORS).
import {
  MIN_PART_BYTES, PART_SECONDS, RESUME_FIRST_SEG, pickMimeType, partContentType, partId, PartBuffer, SegmentLedger,
  MediaClock, SpeakerTimeline, mergeNames, UploadQueue, backoffMs,
} from "./rec-core.js";
import * as db from "./rec-store.js";

const VIDEO_BPS = 2_500_000, AV_AUDIO_BPS = 128_000, MIC_BPS = 32_000;
const SLICE_MS = 5000;                     // MediaRecorder timeslice
const HEARTBEAT_MS = 2 * 60 * 1000;
const MIN_SEC = 10;                        // shorter recordings are discarded (abort)
const STALE_MS = 3 * 24 * 3600 * 1000;     // leftovers older than this are dropped
const MAX_RESTARTS = 6;

let S = null;                 // the live recording (one at a time)
const finishing = new Set();  // meetingIds being uploaded/finished

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = (ms) => new Date(ms).toISOString();
const log = (...a) => console.log("[octo-rec]", ...a);

function updateHash() {
  const h = S ? (S.state === "recording" ? "recording" : "stopping") : finishing.size ? "uploading" : "idle";
  if (location.hash !== "#" + h) location.hash = h;
}

function toSW(msg) {
  return new Promise((resolve) => {
    try { chrome.runtime.sendMessage(msg, (r) => { void chrome.runtime.lastError; resolve(r || {}); }); }
    catch (e) { resolve({ error: String(e && e.message) }); }
  });
}
const api = (body) => toSW({ type: "rec-api", body });
const emit = (event, data = {}) => toSW({ type: "rec-event", event, ...data });

// ---------- upload queue (presigned URLs in batches via /api/rec parts, PUT straight to R2) ----------
function urlFetcher(meetingId) {
  return async (track, seg, from, count) => {
    const r = await api({ action: "parts", meetingId, track, seg, from, count });
    if (r && r.ok && Array.isArray(r.urls)) return r.urls;
    if (r && r.needAuth) throw Object.assign(new Error("need_auth"), { auth: true });
    const st = r && r._status;
    if ([400, 403, 404, 409, 410].includes(st)) throw Object.assign(new Error((r && r.error) || `parts_${st}`), { fatal: true, status: st });
    throw new Error((r && r.error) || "parts_failed");
  };
}
async function putPart(url, blob, type) {
  try {
    const r = await fetch(url, { method: "PUT", body: blob, headers: { "content-type": type } });
    return { ok: r.ok, status: r.status };
  } catch (e) { return { ok: false, status: 0 }; }
}
function makeQueue(s) {
  return new UploadQueue({
    getUrls: urlFetcher(s.meetingId),
    put: putPart,
    store: { save: (it) => db.savePart({ ...it, meetingId: s.meetingId }), load: db.loadPart, remove: db.removePart },
    onFatal: (e) => { log("upload refused", e.message); if (S === s && s.state === "recording") stop("server_closed"); },
    onRetry: ({ error, attempt, lost, item }) => {
      if (lost) log("part missing from storage", item && item.id);
      else if (attempt === 1 || attempt % 10 === 0) log("upload retry", attempt, error && error.message);
      if (error && error.auth && !s.authAsked) { s.authAsked = true; emit("auth", { meetingId: s.meetingId, tabId: s.tabId }); }
    },
    onUploaded: () => { s.authAsked = false; },
  });
}

// ---------- session state ----------
function newSession(o) {
  const s = {
    meetingId: o.meetingId, tabId: o.tabId, code: o.code || null, partSeconds: Number(o.partSeconds) || PART_SECONDS,
    startedAtMs: o.startedAtMs || Date.now(), endedAtMs: o.endedAtMs || null, state: "recording",
    maxSec: (Number(o.maxMinutes) || 240) * 60, maxMinutes: Number(o.maxMinutes) || 240,
    ledger: new SegmentLedger(o.ledger, o.firstSeg ? { firstSeg: o.firstSeg } : undefined), clock: new MediaClock(o.closedSec || 0),
    timeline: new SpeakerTimeline({ minHoldSec: 1 }, o.timeline || []), roster: Array.isArray(o.roster) ? o.roster : [],
    micOk: !!o.micOk, micMuted: false, mime: o.mime || { av: "", mic: "" }, resumedRemote: !!o.resumedRemote,
    rec: {}, streams: [], ctx: null, micGain: null, av: null, micOnly: null, hb: null, cap: null, restarts: 0, restarting: {}, authAsked: false,
  };
  s.queue = makeQueue(s);
  return s;
}
function metaOf(s) {
  return {
    meetingId: s.meetingId, tabId: s.tabId, code: s.code, partSeconds: s.partSeconds, maxMinutes: s.maxMinutes, startedAtMs: s.startedAtMs,
    endedAtMs: s.endedAtMs, state: s.state, ledger: s.ledger.toJSON(), closedSec: s.clock.closedSec,
    segStartMs: s.clock.segStartMs, aliveMs: Date.now(), timeline: s.timeline.toJSON(), roster: s.roster,
    micOk: s.micOk, mime: s.mime, resumedRemote: s.resumedRemote,
  };
}
const persist = (s) => db.saveSession(metaOf(s));
// Rebuild a session from IndexedDB (after the offscreen document or the browser restarted).
async function sessionFromMeta(meta) {
  const open = meta.segStartMs ? Math.max(0, (meta.aliveMs || meta.segStartMs) - meta.segStartMs) / 1000 : 0;
  const s = newSession({ ...meta, closedSec: (Number(meta.closedSec) || 0) + open });
  const parts = await db.listParts(meta.meetingId).catch(() => []);
  for (const p of parts) s.ledger.addPart(p.track, p.seg, p.n); // a part saved after the last meta write
  s.queue.restore(parts);
  return s;
}

// ---------- capture ----------
function tabStream(streamId, simple) {
  const src = { chromeMediaSource: "tab", chromeMediaSourceId: streamId };
  // Fixed 1920x1080 (min = max): constant frame size for the whole recording (the server copies the
  // H.264 stream into mp4 without re-encoding); a window that is not 16:9 is letterboxed.
  const size = simple ? { maxWidth: 1920, maxHeight: 1080 } : { minWidth: 1920, maxWidth: 1920, minHeight: 1080, maxHeight: 1080 };
  return navigator.mediaDevices.getUserMedia({
    audio: { mandatory: src },
    video: { mandatory: { ...src, ...size, maxFrameRate: 30 } },
  });
}
async function micState() {
  try { return (await navigator.permissions.query({ name: "microphone" })).state; } catch (e) { return "unknown"; }
}
async function wireMedia(s, tab, useMic) {
  s.streams.push(tab);
  const vtrack = tab.getVideoTracks()[0];
  if (!vtrack) throw new Error("no_video_track");
  let mic = null;
  if (useMic) {
    try {
      mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      s.streams.push(mic);
    } catch (e) { log("microphone unavailable", e && e.name); }
  }
  s.micOk = !!mic;
  const ctx = s.ctx = new AudioContext();
  const mix = ctx.createMediaStreamDestination();
  const tabAudio = tab.getAudioTracks()[0];
  if (tabAudio) {
    const src = ctx.createMediaStreamSource(tab);
    src.connect(ctx.destination); // capturing a tab mutes it for the user: play it back so they keep hearing the meeting
    src.connect(mix);
  }
  if (mic) {
    s.micGain = ctx.createGain();
    s.micGain.gain.value = s.micMuted ? 0 : 1; // follows Meet's own mute button (meet.js reports it)
    ctx.createMediaStreamSource(mic).connect(s.micGain);
    s.micGain.connect(mix);
    const micDest = ctx.createMediaStreamDestination();
    s.micGain.connect(micDest);
    s.micOnly = micDest.stream;
  }
  try { await ctx.resume(); } catch (e) { /* reported below */ }
  if (ctx.state === "running") s.av = new MediaStream([vtrack, mix.stream.getAudioTracks()[0]]);
  else { log("AudioContext not running:", ctx.state); s.av = new MediaStream(tabAudio ? [vtrack, tabAudio] : [vtrack]); }
  s.mime = { av: pickMimeType((t) => MediaRecorder.isTypeSupported(t), "av"), mic: pickMimeType((t) => MediaRecorder.isTypeSupported(t), "mic") };
  vtrack.addEventListener("ended", () => { if (S === s) stop("capture_ended"); });
}
function teardownMedia(s) {
  for (const st of s.streams) for (const t of st.getTracks()) { try { t.stop(); } catch (e) { /* already stopped */ } }
  try { if (s.ctx && s.ctx.state !== "closed") s.ctx.close(); } catch (e) { /* closed */ }
  s.streams = []; s.ctx = null; s.micGain = null;
}

// ---------- recorders ----------
function emitPart(s, r, part) {
  const blob = new Blob(part.chunks, { type: s.mime[r.track] || partContentType(r.track) });
  s.ledger.addPart(r.track, r.seg, part.n);
  s.queue.add({ id: partId(s.meetingId, r.track, r.seg, part.n), track: r.track, seg: r.seg, n: part.n, blob });
  persist(s);
}
function startRecorder(s, track, seg) {
  const stream = track === "av" ? s.av : s.micOnly;
  const opts = track === "av"
    ? { videoBitsPerSecond: VIDEO_BPS, audioBitsPerSecond: AV_AUDIO_BPS }
    : { audioBitsPerSecond: MIC_BPS };
  if (s.mime[track]) opts.mimeType = s.mime[track];
  const rec = new MediaRecorder(stream, opts);
  const buf = new PartBuffer({ maxBytes: MIN_PART_BYTES, maxMs: s.partSeconds * 1000, startMs: Date.now() });
  const r = { track, seg, rec, buf };
  r.stopped = new Promise((resolve) => {
    rec.ondataavailable = (e) => {
      if (!e.data || !e.data.size) return;
      const p = buf.add(e.data, Date.now());
      if (p) emitPart(s, r, p);
    };
    rec.onstop = () => { const p = buf.flush(Date.now()); if (p) emitPart(s, r, p); resolve(); };
  });
  rec.onerror = (e) => { log("recorder error", track, e && e.error && e.error.name); restartTrack(s, track); };
  rec.start(SLICE_MS);
  return r;
}
function startSegment(s, tracks = ["av", "mic"]) {
  for (const t of tracks) {
    if (t === "mic" && !s.micOnly) continue;
    s.rec[t] = startRecorder(s, t, s.ledger.open(t));
  }
  if (tracks.includes("av")) s.clock.startSegment(Date.now());
}
async function stopRecorders(s, tracks) {
  const recs = (tracks || Object.keys(s.rec)).map((t) => s.rec[t]).filter(Boolean);
  for (const r of recs) { try { if (r.rec.state !== "inactive") r.rec.stop(); } catch (e) { /* already stopped */ } }
  await Promise.race([Promise.all(recs.map((r) => r.stopped)), sleep(6000)]);
}
// A recorder failed: close its segment and open a new one (seg + 1) on the same streams.
async function restartTrack(s, track) {
  if (S !== s || s.state !== "recording" || s.restarting[track]) return;
  if (++s.restarts > MAX_RESTARTS) { stop("recorder_error"); return; }
  s.restarting[track] = true;
  try {
    await stopRecorders(s, [track]);
    if (S !== s || s.state !== "recording") return;
    if (track === "av") s.clock.endSegment(Date.now());
    startSegment(s, [track]);
    persist(s);
  } catch (e) { log("restart failed", e && e.message); stop("recorder_error"); }
  finally { s.restarting[track] = false; }
}

async function heartbeat(s) {
  if (S !== s || s.state !== "recording") return;
  persist(s);
  const r = await api({ action: "heartbeat", meetingId: s.meetingId, sec: Math.round(s.clock.sec(Date.now())) });
  if (r && (r.finished || [403, 404, 409, 410].includes(r._status)) && S === s && s.state === "recording") stop("server_closed");
}
// Timers of a live recording: heartbeat every 2 min, and the plan's meeting length cap (the server stops
// handing out upload URLs past it).
function startTimers(s) {
  s.hb = setInterval(() => heartbeat(s), HEARTBEAT_MS);
  s.cap = setInterval(() => { if (S === s && s.state === "recording" && s.clock.sec(Date.now()) >= s.maxSec) stop("max_duration"); }, 15000);
}

// ---------- lifecycle ----------
async function begin(m) {
  if (S) return { ok: false, error: "busy" };
  if (finishing.has(m.meetingId)) return { ok: false, error: "finishing" };
  let tab;
  try { tab = await tabStream(m.streamId, !!m.simple); }
  catch (e) { return { ok: false, error: `capture_failed:${(e && (e.name || e.message)) || e}` }; }
  // The server resumed a meeting that is still recording (the extension restarted mid-call): continue our
  // saved session in new segments; with nothing saved here, start at a segment number no other run used.
  const meta = m.resumed ? await db.loadSession(m.meetingId).catch(() => null) : null;
  const opts = { meetingId: m.meetingId, tabId: m.tabId, code: m.code, partSeconds: m.partSeconds, maxMinutes: m.maxMinutes };
  const s = meta ? await sessionFromMeta({ ...meta, ...opts }) : newSession({ ...opts, firstSeg: m.resumed ? RESUME_FIRST_SEG : 0, resumedRemote: !!m.resumed });
  S = s;
  try {
    await wireMedia(s, tab, m.useMic !== false);
    startSegment(s);
    if (!meta) s.startedAtMs = s.clock.segStartMs; // av seg 0 start = t 0 of the speaker timeline
    await persist(s);
    startTimers(s);
    updateHash();
    log("recording", s.meetingId, s.mime.av, "mic:", s.micOk, meta ? "(continued)" : "");
    return { ok: true, startedAt: s.startedAtMs, micOk: s.micOk, mime: s.mime.av };
  } catch (e) {
    teardownMedia(s); S = null; updateHash();
    if (!meta && !m.resumed) await db.dropSession(s.meetingId);
    return { ok: false, error: String((e && e.message) || e) };
  }
}

// The offscreen document was recreated while a recording was live: continue it in a new segment (or, if
// the tab can no longer be captured, finish with what was saved).
async function resume(m) {
  if (S && S.meetingId === m.meetingId && S.state === "recording") return { ok: true, already: true, startedAt: S.startedAtMs, micOk: S.micOk };
  if (S || finishing.has(m.meetingId)) return { ok: false, error: "busy" };
  const meta = await db.loadSession(m.meetingId).catch(() => null);
  if (!meta) return { ok: false, error: "no_session" };
  const s = await sessionFromMeta(meta);
  let tab = null;
  if (m.streamId) { try { tab = await tabStream(m.streamId, false); } catch (e) { log("resume capture failed", e && e.name); } }
  if (!tab) {
    s.state = "finishing"; s.endedAtMs = meta.aliveMs || Date.now();
    finishSession(s);
    return { ok: false, finishing: true };
  }
  S = s;
  try {
    await wireMedia(s, tab, meta.micOk !== false);
    startSegment(s);
    await persist(s);
    startTimers(s);
    updateHash();
    log("resumed", s.meetingId, "segments:", JSON.stringify(s.ledger.manifest()));
    return { ok: true, resumed: true, startedAt: s.startedAtMs, micOk: s.micOk };
  } catch (e) {
    teardownMedia(s); S = null;
    s.state = "finishing"; s.endedAtMs = Date.now();
    finishSession(s);
    return { ok: false, finishing: true, error: String((e && e.message) || e) };
  }
}

async function stop(reason) {
  const s = S;
  if (!s || s.state !== "recording") return { ok: true, already: true };
  s.state = "stopping"; updateHash();
  clearInterval(s.hb); clearInterval(s.cap);
  emit("stopping", { meetingId: s.meetingId, tabId: s.tabId, reason });
  const end = Date.now();
  await stopRecorders(s);
  s.clock.endSegment(end);
  s.endedAtMs = end;
  teardownMedia(s);
  s.state = "finishing";
  S = null; // a new recording can start while this one finishes uploading
  await persist(s);
  log("stopped", s.meetingId, reason, `${Math.round(s.clock.closedSec)}s`);
  finishSession(s);
  return { ok: true };
}

async function finishSession(s) {
  if (finishing.has(s.meetingId)) return;
  finishing.add(s.meetingId); updateHash();
  let result = "finished", detail = "";
  try {
    const durationSec = Math.round(s.clock.closedSec);
    if (durationSec < MIN_SEC || s.ledger.partsOf("av") === 0) {
      s.queue.stop();
      // Never discard a meeting another run of the extension started recording (server "resumed").
      if (!s.resumedRemote) await api({ action: "abort", meetingId: s.meetingId });
      result = "aborted";
      return;
    }
    emit("uploading", { meetingId: s.meetingId, tabId: s.tabId, pending: s.queue.pending });
    if (!(await s.queue.drain())) {
      if (!s.queue.fatal) { result = "failed"; detail = "upload_stopped"; return; }
      detail = s.queue.fatal.message; // refused (e.g. the plan's length cap): finish with what reached R2
    }
    const body = {
      action: "finish", meetingId: s.meetingId, durationSec,
      startedAt: iso(s.startedAtMs), endedAt: iso(s.endedAtMs || Date.now()),
      segments: s.ledger.uploadedManifest(s.queue.items), speakerTimeline: s.timeline.toJSON(), rosterNames: s.roster, micOk: !!s.micOk,
    };
    for (let attempt = 1; ; attempt++) {
      const r = await api(body);
      if (r && r.ok) break;
      const st = r && r._status;
      if (st >= 400 && st < 500 && st !== 401 && st !== 408 && st !== 429) { result = "failed"; detail = (r && r.error) || `finish_${st}`; return; }
      if (r && r.needAuth && !s.authAsked) { s.authAsked = true; emit("auth", { meetingId: s.meetingId, tabId: s.tabId }); }
      await sleep(backoffMs(attempt, { baseMs: 2000, maxMs: 60000 }));
    }
  } catch (e) {
    result = "failed"; detail = String((e && e.message) || e);
  } finally {
    // Done either way: finished, discarded, or refused by the server (nothing left that could be sent).
    await db.dropSession(s.meetingId);
    finishing.delete(s.meetingId); updateHash();
    const remaining = (await db.listSessions().catch(() => [])).length;
    log("ended", s.meetingId, result, detail);
    emit("ended", { meetingId: s.meetingId, tabId: s.tabId, result, detail, remaining, idle: !S && !finishing.size });
  }
}

// Finish every leftover session in IndexedDB (browser restart, extension update, crashed recorder).
async function recoverAll() {
  const sessions = await db.listSessions().catch(() => []);
  const started = [];
  for (const meta of sessions) {
    if ((S && S.meetingId === meta.meetingId) || finishing.has(meta.meetingId)) { started.push(meta.meetingId); continue; }
    if (Date.now() - (meta.aliveMs || 0) > STALE_MS) { await db.dropSession(meta.meetingId); continue; }
    const s = await sessionFromMeta(meta);
    s.state = "finishing";
    s.endedAtMs = meta.endedAtMs || meta.aliveMs || Date.now();
    finishSession(s);
    started.push(meta.meetingId);
  }
  return { ok: true, count: started.length, meetingIds: started };
}

// ---------- messages ----------
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target !== "offscreen" || sender.id !== chrome.runtime.id) return false;
  const fromTab = sender.tab ? sender.tab.id : null;
  // Live signals from meet.js in the recorded tab (fire and forget).
  if (msg.type === "rec-speaker" || msg.type === "rec-roster" || msg.type === "rec-mic-muted") {
    const s = S;
    if (!s || s.state !== "recording" || fromTab !== s.tabId) return false;
    if (msg.type === "rec-speaker") s.timeline.push(msg.name, s.clock.sec(Number(msg.at) || Date.now()));
    else if (msg.type === "rec-roster") s.roster = mergeNames(s.roster, Array.isArray(msg.names) ? msg.names.slice(0, 300) : []);
    else {
      s.micMuted = !!msg.muted;
      if (s.micGain && s.ctx) s.micGain.gain.setTargetAtTime(s.micMuted ? 0 : 1, s.ctx.currentTime, 0.02);
    }
    return false;
  }
  // Control messages: only from the service worker (no tab).
  if (fromTab != null) return false;
  (async () => {
    switch (msg.type) {
      case "rec-mic-state": return { state: await micState() };
      case "rec-begin": return begin(msg);
      case "rec-resume": return resume(msg);
      case "rec-stop": return stop(msg.reason || "user");
      case "rec-recover": return recoverAll();
      case "rec-status": return { ok: true, active: !!S, state: S ? S.state : "idle", meetingId: S && S.meetingId, tabId: S && S.tabId, startedAt: S && S.startedAtMs, micOk: S && S.micOk, finishing: finishing.size };
      default: return { ok: false, error: "unknown" };
    }
  })().then(sendResponse, (e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
  return true;
});

updateHash();
