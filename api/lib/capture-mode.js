// Who records a meeting (pure functions; the endpoints load the rows and write the results).
//
//   bot        (default, "modo Read.ai") the notetaker joins every meeting by itself; nobody has to click anything.
//              The extension, when installed, only shows the OctoMeet button in Meet and admits the notetaker.
//   hybrid     Google Meet: the person's Chrome extension records when they click its icon, and the notetaker
//              joins only as a fallback. Zoom and Teams: the notetaker, as before.
//   extension  never send the notetaker. Zoom and Teams are not recorded (the extension only knows Google Meet).
//
// A company's policy (organizations.settings.captureMode) wins over the person's own (app_users.policy.captureMode).
//
// The hybrid HOLD. Only the extension 3.1+ asks for it, with GET /api/meet-presence?hybrid=1, which it sends once
// its owner is inside the call. Nobody else is ever delayed: without the extension, with an older one, or not in
// the call, nothing asks, and the notetaker joins on time exactly as before.
//   kind 'hold'   the notetaker has not knocked yet: its job is cancelled now and the row leaves /api/bot/pending
//                 until shortly before `until`, when the orchestrator re-arms it to knock right at `until`.
//   kind 'lobby'  the notetaker is already in the lobby (or entering): nothing is cancelled, the extension only waits
//                 until `until` before admitting it.
// A click on the extension icon meanwhile (POST /api/rec start) takes the row over and cancels the notetaker job.
// stage_info.hybridHold = { kind, at, until, start }: `start` pins the hold to the meeting start it was made for,
// so a meeting moved in the calendar never inherits an old hold.

export const CAPTURE_MODES = ['hybrid', 'extension', 'bot'];
export const DEFAULT_CAPTURE_MODE = 'bot';
export const WAIT_MIN = { min: 1, max: 10, def: 2 };
export const KNOCK_BEFORE_MS = 60 * 1000;   // the worker asks to join 60 s before joinAt
export const KNOCK_GUARD_MS = 75 * 1000;    // a 'joining' row this close to its start may already be knocking
export const PREBOOT_MS = 120 * 1000;       // re-arm this long before the hold ends: boot, then knock at `until`
const HOLD_FROM_MS = 30 * 60000;            // a hold is made from 30 min before the start...
const HOLD_TO_MS = 60 * 60000;              // ...to 60 min after it

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const ms = (v) => { const t = Date.parse(v || ''); return Number.isFinite(t) ? t : NaN; };
const iso = (t) => new Date(t).toISOString();

export const normalizeCaptureMode = (v) => (CAPTURE_MODES.includes(v) ? v : null);

export function normalizeWaitMin(v) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && v !== null && v !== '' ? Math.min(WAIT_MIN.max, Math.max(WAIT_MIN.min, n)) : WAIT_MIN.def;
}

const inOrg = (user, org) => !!org?.id && !!user && user.org_id === org.id;

// The mode that applies to this person: their company's, else their own, else the default (bot).
export function effectiveCaptureMode(user, org) {
  if (inOrg(user, org)) return normalizeCaptureMode(obj(org.settings).captureMode) || DEFAULT_CAPTURE_MODE;
  return normalizeCaptureMode(obj(user?.policy).captureMode) || DEFAULT_CAPTURE_MODE;
}
export const captureModeSource = (user, org) => (inOrg(user, org) ? 'org' : 'user');

// Minutes the hybrid banner waits for a click: the company's choice, else HYBRID_WAIT_MIN, else 2.
export function hybridWaitMin(user, org, env = {}) {
  const own = inOrg(user, org) ? obj(org.settings).hybridWaitMin : undefined;
  return normalizeWaitMin(own ?? env.HYBRID_WAIT_MIN);
}

const isMeet = (row) => obj(row?.stage_info).platform === 'google_meet' || /^https:\/\/meet\.google\.com\//i.test(String(row?.meeting_url || ''));
const isBrowserRow = (row) => obj(row?.stage_info).captureVia === 'extension';

// The row's hold, when it is valid and still belongs to the row's current start time.
export function holdOf(row) {
  const h = obj(obj(row?.stage_info).hybridHold);
  if (!['hold', 'lobby'].includes(h.kind) || !Number.isFinite(ms(h.until))) return null;
  if (!Number.isFinite(ms(h.start)) || ms(h.start) !== ms(row?.start_time)) return null;
  return { kind: h.kind, at: h.at || null, until: h.until, start: h.start };
}

// meet-presence?hybrid=1: should the notetaker wait for this person's click?
//   { action: 'none' }                      nothing changes (not hybrid, not a waiting notetaker row, too early/late)
//   { action: 'existing', hold }            already decided earlier (one hold per meeting)
//   { action: 'hold' | 'lobby', hold }      write stage_info.hybridHold (and, for 'hold', cancel the job)
export function decideHybridHold(row, { mode, now = Date.now(), waitMs = WAIT_MIN.def * 60000 } = {}) {
  if (mode !== 'hybrid' || !row || row.capture_mode !== 'inhouse_bot' || row.org_primary_id || isBrowserRow(row) || !isMeet(row)) return { action: 'none' };
  const existing = holdOf(row);
  if (existing) return { action: 'existing', hold: existing };
  if (row.status !== 'scheduled' && row.status !== 'joining') return { action: 'none' };
  const start = ms(row.start_time);
  if (!Number.isFinite(start) || now < start - HOLD_FROM_MS || now > start + HOLD_TO_MS) return { action: 'none' };
  // 'scheduled' = no worker has reported yet (it posts 'joining' when it boots, before knocking); a booted
  // worker waits for joinAt - 60 s, so a 'joining' row well before its start has not knocked either.
  const beforeKnock = row.status === 'scheduled' || now < start - KNOCK_GUARD_MS;
  const until = Math.max(now, start) + waitMs;
  if (beforeKnock) return { action: 'hold', hold: { kind: 'hold', at: iso(now), until: iso(until), start: iso(start) } };
  return { action: 'lobby', hold: { kind: 'lobby', at: iso(now), until: iso(now + waitMs), start: iso(start) } };
}

// /api/bot/pending: may the orchestrator arm a notetaker for this row now, and for when?
// Applies on top of the feed's own status/window filter, which still decides everything else.
export function pendingPlan(row, { mode, platform, now = Date.now() } = {}) {
  if (mode === 'extension') return { include: false, reason: 'extension_only' };
  const hold = mode === 'hybrid' && platform === 'google_meet' && row?.status === 'scheduled' ? holdOf(row) : null;
  if (hold?.kind === 'hold') {
    const until = ms(hold.until);
    if (now < until - PREBOOT_MS) return { include: false, reason: 'hybrid_hold' };
    return { include: true, joinAt: iso(until + KNOCK_BEFORE_MS) }; // knocks right when the banner's countdown ends
  }
  return { include: true, joinAt: row?.start_time || null };
}

// Does an automatic path (calendar arming, a manual "send the notetaker") send a bot at all?
export const sendsBot = (mode) => mode !== 'extension';

// The extension's in-call view of the hold.
export function holdView(hold, now = Date.now()) {
  if (!hold) return null;
  const until = ms(hold.until);
  return { kind: hold.kind, until: hold.until, active: now < until, remainingMs: Math.max(0, until - now) };
}

// Modes for several owners at once (the pending feed, calendar arming). `database` is api/lib/supa.js sb.
// Fails open: an unreadable owner or company keeps the default ('bot'),
// so a lookup error can only ever send a notetaker, never lose a recording.
export async function loadCaptureModes(database, userIds) {
  const enc = encodeURIComponent;
  const ids = [...new Set((userIds || []).filter(Boolean))];
  const out = Object.create(null);
  ids.forEach((id) => { out[id] = DEFAULT_CAPTURE_MODE; });
  if (!ids.length) return out;
  try {
    const users = (await database(`app_users?id=in.(${ids.map(enc).join(',')})&select=id,org_id,policy`)) || [];
    const orgIds = [...new Set(users.map((u) => u.org_id).filter(Boolean))];
    const orgs = Object.create(null);
    if (orgIds.length) {
      const rows = await database(`organizations?id=in.(${orgIds.map(enc).join(',')})&select=id,settings`).catch(() => []);
      (rows || []).forEach((o) => { orgs[o.id] = o; });
    }
    users.forEach((u) => { out[u.id] = effectiveCaptureMode(u, orgs[u.org_id] || null); });
  } catch { /* defaults stay */ }
  return out;
}
