// cost-v2 (2026-12-13): meetings recorded by the user's OWN browser (OctoMeet Chrome extension).
// No bot machine runs during the call (the single biggest cost); the extension uploads the recording to R2 in
// parts and a small machine only joins + transcribes it afterwards. The meeting row uses capture_mode
// "inhouse_bot" on purpose: playback, sharing, colleagues' copies, recap mails and media purge then treat it
// exactly like a bot recording (same R2 keys, same /api/bot/ingest delivery). stage_info.captureVia tells them apart.
import { httpsServiceOrigin } from './service-url.js';

const enc = encodeURIComponent;
export const MEET_CODE = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/;
const TRACKS = new Set(['av', 'mic']);
const MAX_PART_BATCH = 20, MAX_PART_INDEX = 20000, MAX_SEGMENTS = 100;
const HEARTBEAT_STALE_MS = 15 * 60000;
export const PART_SECONDS = 30;

const bad = (code, status = 400) => Object.assign(new Error(code), { code, status });
const pad = (n, w) => String(n).padStart(w, '0');
export const partKey = (userId, meetingId, track, seg, n) => `rec-parts/${userId}/${meetingId}/${track}-s${pad(seg, 2)}-p${pad(n, 6)}.webm`;
const isoOrNull = (v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? new Date(Date.parse(v)).toISOString() : null);
const isExtension = (row) => row?.stage_info?.captureVia === 'extension';

export function normSegments(list) {
  if (!Array.isArray(list)) return [];
  const bySeg = new Map();
  for (const s of list.slice(0, MAX_SEGMENTS)) {
    const seg = Math.floor(Number(s?.seg)), parts = Math.floor(Number(s?.parts));
    if (!(seg >= 0 && seg < MAX_SEGMENTS) || !(parts >= 1 && parts <= MAX_PART_INDEX)) continue;
    bySeg.set(seg, Math.max(parts, bySeg.get(seg) || 0));
  }
  return [...bySeg.entries()].sort((a, b) => a[0] - b[0]).map(([seg, parts]) => ({ seg, parts }));
}

// Meet's speaking indicator flickers; collapse sub-second blips and keep the payload small enough for the
// orchestrator (256 kB JSON limit) even on a 4-hour meeting.
export function compactTimeline(list, { minSec = 0.7, maxEntries = 5000 } = {}) {
  const src = (Array.isArray(list) ? list : [])
    .map((e) => ({ t: Math.max(0, Math.round((Number(e?.t) || 0) * 100) / 100), name: String(e?.name ?? '').trim().slice(0, 80) }))
    .filter((e) => Number.isFinite(e.t)).sort((a, b) => a.t - b.t);
  const out = [];
  for (let i = 0; i < src.length; i++) {
    const e = src[i], next = src[i + 1];
    if (next && next.t - e.t < minSec && out.length) continue; // a blip: the previous speaker keeps the floor
    const last = out[out.length - 1];
    if (last && last.name === e.name) continue;
    if (last && last.t === e.t) { out[out.length - 1] = e; continue; }
    out.push(e);
  }
  return out.length > maxEntries ? out.filter((_, i) => i % Math.ceil(out.length / maxEntries) === 0) : out;
}

export function ownerNameOf(user) {
  const n = String(user?.name || user?.full_name || '').trim();
  if (n) return n.slice(0, 80);
  const local = String(user?.email || '').split('@')[0];
  return local ? local.replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 80) : '';
}

export function createRecHandler(deps) {
  const { sb, currentUser, orchFetch = fetch, stopOrchestratorJob, recordingGate, now = () => Date.now(), env = process.env } = deps;

  async function orch(path, body) {
    if (!env.BOT_ORCHESTRATOR_URL) throw bad('orchestrator_not_configured', 501);
    const r = await orchFetch(httpsServiceOrigin(env.BOT_ORCHESTRATOR_URL) + path, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'application/json', 'x-orch-secret': env.ORCH_SHARED_SECRET || '' },
      body: JSON.stringify(body),
    }).catch(() => null);
    if (!r || !r.ok) throw bad('orchestrator_unavailable', 502);
    return r.json().catch(() => ({}));
  }

  async function ownRecording(user, meetingId, { allowProcessing = false } = {}) {
    if (!/^[A-Za-z0-9-]{1,64}$/.test(String(meetingId || ''))) throw bad('invalid_meeting');
    const rows = await sb(`meetings?id=eq.${enc(meetingId)}&user_id=eq.${enc(user.id)}&select=id,user_id,status,start_time,meeting_url,stage_info,status_synced_at&limit=1`);
    const row = rows?.[0];
    if (!row || !isExtension(row)) throw bad('not_found', 404);
    if (row.status !== 'recording' && !(allowProcessing && row.status === 'processing')) throw bad('not_recording', 409);
    return row;
  }

  async function start(user, body) {
    const code = String(body.meetingCode || '').trim().toLowerCase();
    if (!MEET_CODE.test(code)) throw bad('invalid_meeting');
    const gate = await recordingGate(user.id);
    if (gate && gate.allow === false) return { ok: true, record: false, reason: 'limit', message: gate.reason || 'recording limit reached' };
    const meetingUrl = `https://meet.google.com/${code}`;
    const t = now(), iso = new Date(t).toISOString();
    const rows = await sb(`meetings?user_id=eq.${enc(user.id)}&meeting_url=eq.${enc(meetingUrl)}&status=in.(scheduled,joining,in_call,recording)` +
      `&select=id,status,start_time,end_time,stage_info,status_synced_at,org_primary_id,capture_mode&order=created_at.desc&limit=5`) || [];
    const current = rows.filter((r) => r.status !== 'scheduled' || Date.parse(r.start_time) <= t + 10 * 60000);
    // The extension restarted mid-call: keep filling the same meeting (a new segment), never a duplicate.
    const mine = current.find((r) => isExtension(r) && r.status === 'recording' && t - Date.parse(r.status_synced_at || r.start_time) < HEARTBEAT_STALE_MS);
    if (mine) return { ok: true, record: true, resumed: true, meetingId: mine.id, partSeconds: PART_SECONDS, maxMinutes: gate?.maxMeetingMin || 240 };
    // A colleague's notetaker covers this meeting (one capture per company), or the bot is already in the call.
    if (current.some((r) => r.org_primary_id)) return { ok: true, record: false, reason: 'colleague_recording' };
    const live = current.find((r) => !isExtension(r) && (r.status === 'in_call' || r.status === 'recording'));
    if (live) return { ok: true, record: false, reason: 'bot_active', meetingId: live.id };
    // A bot was about to join this same meeting: the browser takes over (cheaper, no admission needed) and
    // keeps the calendar row (title, attendees, colleagues), then the scheduled bot job is cancelled.
    const armed = current.find((r) => !isExtension(r) && (r.status === 'scheduled' || r.status === 'joining') && r.capture_mode === 'inhouse_bot');
    if (armed) {
      const changed = await sb(`meetings?id=eq.${enc(armed.id)}&user_id=eq.${enc(user.id)}&status=eq.${enc(armed.status)}`, {
        method: 'PATCH', prefer: 'return=representation',
        body: { status: 'recording', source: 'Meet (extension)', start_time: iso, status_synced_at: iso, stage_info: { ...(armed.stage_info || {}), captureVia: 'extension' } },
      });
      if (changed?.length) {
        await stopOrchestratorJob(armed.id);
        return { ok: true, record: true, tookOverBot: true, meetingId: armed.id, partSeconds: PART_SECONDS, maxMinutes: gate?.maxMeetingMin || 240 };
      }
    }
    const created = await sb('meetings', {
      method: 'POST', prefer: 'return=representation',
      body: {
        user_id: user.id, title: String(body.title || '').trim().slice(0, 200) || 'Google Meet', source: 'Meet (extension)',
        meeting_url: meetingUrl, status: 'recording', capture_mode: 'inhouse_bot', start_time: iso, status_synced_at: iso,
        calendar_event_id: typeof body.calendarEventId === 'string' && body.calendarEventId ? body.calendarEventId.slice(0, 200) : null,
        stage_info: { captureVia: 'extension' },
      },
    });
    return { ok: true, record: true, meetingId: created[0].id, partSeconds: PART_SECONDS, maxMinutes: gate?.maxMeetingMin || 240 };
  }

  async function parts(user, body) {
    // processing + not finished = the stale sweep flipped it during a network gap; uploads must still land.
    const row = await ownRecording(user, body.meetingId, { allowProcessing: true });
    if (row.stage_info?.recFinished) throw bad('not_recording', 409);
    const track = String(body.track || ''), seg = Math.floor(Number(body.seg)), from = Math.floor(Number(body.from)), count = Math.floor(Number(body.count) || 1);
    if (!TRACKS.has(track) || !(seg >= 0 && seg < MAX_SEGMENTS) || !(from >= 0) || !(count >= 1 && count <= MAX_PART_BATCH) || from + count > MAX_PART_INDEX) throw bad('invalid_parts');
    // Hard length cap (cost): no upload slots past the plan's meeting limit + a margin.
    const gate = await recordingGate(user.id);
    const capMin = Math.min(240, Number(gate?.maxMeetingMin) || 240) + 15;
    if (now() - Date.parse(row.start_time) > capMin * 60000) throw bad('time_limit', 409);
    const keys = Array.from({ length: count }, (_, i) => partKey(user.id, row.id, track, seg, from + i));
    const { urls } = await orch('/media/rec-presign', { keys });
    if (!urls || keys.some((k) => typeof urls[k] !== 'string')) throw bad('presign_failed', 502);
    return { ok: true, urls: keys.map((k, i) => ({ n: from + i, url: urls[k] })) };
  }

  async function heartbeat(user, body) {
    const row = await ownRecording(user, body.meetingId, { allowProcessing: true });
    if (row.stage_info?.recFinished) return { ok: true, finished: true };
    await sb(`meetings?id=eq.${enc(row.id)}&user_id=eq.${enc(user.id)}`, { method: 'PATCH', body: { status: 'recording', status_synced_at: new Date(now()).toISOString() } });
    return { ok: true };
  }

  async function finish(user, body) {
    const row = await ownRecording(user, body.meetingId, { allowProcessing: true });
    if (row.stage_info?.recFinished) return { ok: true, alreadyFinished: true };
    const av = normSegments(body.segments?.av), mic = normSegments(body.segments?.mic);
    const iso = new Date(now()).toISOString();
    const startedAt = isoOrNull(body.startedAt) || row.start_time, endedAt = isoOrNull(body.endedAt) || iso;
    const durationSec = Math.max(0, Math.min(6 * 3600, Math.round(Number(body.durationSec) || (Date.parse(endedAt) - Date.parse(startedAt)) / 1000 || 0)));
    const base = { ...(row.stage_info || {}), captureVia: 'extension' };
    if (!av.length) {
      await sb(`meetings?id=eq.${enc(row.id)}&user_id=eq.${enc(user.id)}`, { method: 'PATCH', body: { status: 'error', error: 'No recording was uploaded from the browser.', status_synced_at: iso, stage_info: { ...base, recFinished: true } } });
      return { ok: true, empty: true };
    }
    const extension = { startedAt, endedAt, durationSec, parts: { av: av.reduce((n, s) => n + s.parts, 0), mic: mic.reduce((n, s) => n + s.parts, 0) }, micOk: body.micOk === true };
    await sb(`meetings?id=eq.${enc(row.id)}&user_id=eq.${enc(user.id)}`, {
      method: 'PATCH', body: { status: 'processing', status_synced_at: iso, end_time: endedAt, duration_min: Math.max(1, Math.round(durationSec / 60)), stage_info: { ...base, recFinished: true, extension } },
    });
    const gate = await recordingGate(user.id).catch(() => null);
    try {
      await orch('/media/rec-process', {
        meetingId: row.id, userId: user.id, meetingUrl: row.meeting_url, ownerName: ownerNameOf(user), maxMeetingMin: gate?.maxMeetingMin || 240,
        manifest: {
          segments: { av, mic }, durationSec, startedAt, endedAt, micOk: body.micOk === true,
          speakerTimeline: compactTimeline(body.speakerTimeline),
          rosterNames: (Array.isArray(body.rosterNames) ? body.rosterNames : []).filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().slice(0, 120)).slice(0, 200),
        },
      });
    } catch (e) {
      // Let the extension retry finish (the parts stay in R2).
      await sb(`meetings?id=eq.${enc(row.id)}&user_id=eq.${enc(user.id)}`, { method: 'PATCH', body: { stage_info: { ...base, recFinished: false, extension } } }).catch(() => {});
      throw e;
    }
    return { ok: true };
  }

  async function abort(user, body) {
    const row = await ownRecording(user, body.meetingId);
    await sb(`meetings?id=eq.${enc(row.id)}&user_id=eq.${enc(user.id)}&status=eq.recording`, {
      method: 'PATCH', body: { status: 'skipped', status_synced_at: new Date(now()).toISOString(), stage_info: { ...(row.stage_info || {}), recFinished: true, recAborted: true } },
    });
    return { ok: true };
  }

  const ACTIONS = { start, parts, heartbeat, finish, abort };
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
    let body = {};
    try { body = typeof req.body === 'object' && req.body ? req.body : JSON.parse(req.body || '{}'); } catch { /* empty body */ }
    const user = await currentUser(req, { bearer: true }).catch(() => null);
    if (!user) return res.status(401).json({ needAuth: true });
    const action = ACTIONS[body.action];
    if (!action) return res.status(400).json({ error: 'unknown_action' });
    try {
      return res.status(200).json(await action(user, body));
    } catch (e) {
      if (!e?.status) console.error('rec error:', e?.code || e?.name || 'error');
      return res.status(e?.status || 500).json({ error: e?.code || 'rec_failed' });
    }
  };
}
