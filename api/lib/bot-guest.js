// The notetaker as a calendar guest ("modo Read.ai"): in the Google Meet meetings a person ORGANIZES, OctoMeet adds
// the notetaker's own Google account to the event's guest list. Google Meet lets calendar guests in without asking
// (the "Trusted" access type), so the notetaker no longer waits in the lobby for someone to admit it.
//
// Needs the person's calendar.events grant (an incremental consent, /api/auth/google/start?perm=invite): the base
// sign-in only reads the calendar. policy.botGuest === false turns it off; on by default once granted.
//
// Rules (all of them, checked on the listed event and again on a fresh copy right before writing):
//   - a future, not cancelled event whose own Google Meet conference is the meeting we record;
//   - the person is its organizer (meetings organized by others are never edited);
//   - the notetaker is not a guest yet, and OctoMeet never added it before (extendedProperties.private mark): if the
//     organizer removed it, that choice stands.
// The write is a PATCH with If-Match (a concurrent edit wins: 412 skips this round) and sendUpdates=none (the other
// guests get no email). Best effort: a failure is logged without secrets and never touches scheduling.
import { sb } from './supa.js';
import { getValidToken } from './google.js';
import { GUEST_MARK, guestFieldsOf, botGuestEmail, grantsEventWrite, botGuestEnabled, CALENDAR_EVENTS_SCOPE } from './calendar-guests.js';

export { GUEST_MARK, guestFieldsOf, botGuestEmail, grantsEventWrite, botGuestEnabled, CALENDAR_EVENTS_SCOPE };

export const MAX_INVITES_PER_RUN = 10;
const MEET_CODE_RE = /meet\.google\.com\/([a-z]{3}-[a-z]{4}-[a-z]{3})(?![a-z-])/i;
const enc = encodeURIComponent;

const meetCode = (url) => (String(url || '').match(MEET_CODE_RE)?.[1] || '').toLowerCase();

// 'invite' or the reason not to. `event` is a normalized event (id, start, status, meetingUrl, organizer, selfDeclined
// + guestFieldsOf).
export function inviteDecision(event, { userEmail, botEmail, now = Date.now() } = {}) {
  if (!event || !event.id) return 'no_event';
  if (event.status === 'cancelled' || event.selfDeclined) return 'cancelled';
  const start = Date.parse(event.start || '');
  if (!Number.isFinite(start) || start <= now) return 'not_future';
  const code = meetCode(event.meetingUrl);
  // Only the event's own Meet conference admits its calendar guests (a Meet link pasted in the description does not).
  if (!code || meetCode(event.hangoutLink) !== code) return 'not_meet';
  const me = String(userEmail || '').toLowerCase();
  const bot = String(botEmail || '').toLowerCase();
  if (!bot || !me || me === bot) return 'bot_account';
  if (!(event.organizerSelf || String(event.organizer || '').toLowerCase() === me)) return 'not_organizer';
  if ((event.guests || []).includes(bot)) return 'already_guest';
  if (event.guestMark) return 'already_done';
  return 'invite';
}

// GET the event, re-check it, then PATCH it with the notetaker added. { ok, reason }.
export async function inviteBotToEvent(token, event, { userEmail, botEmail, now = Date.now(), fetchImpl = fetch } = {}) {
  const base = `https://www.googleapis.com/calendar/v3/calendars/primary/events/${enc(event.id)}`;
  const auth = { Authorization: `Bearer ${token}` };
  const got = await fetchImpl(base, { headers: auth, signal: AbortSignal.timeout(8000) });
  if (!got.ok) return { ok: false, reason: `get_${got.status}` };
  const ev = await got.json();
  const fresh = {
    id: ev.id || event.id, status: ev.status, start: ev.start?.dateTime || ev.start?.date, meetingUrl: event.meetingUrl,
    organizer: ev.organizer?.email || null, selfDeclined: false, ...guestFieldsOf(ev),
  };
  const decision = inviteDecision(fresh, { userEmail, botEmail, now });
  if (decision !== 'invite') return { ok: false, reason: decision };
  if (typeof ev.etag !== 'string' || !ev.etag) return { ok: false, reason: 'no_etag' };
  const attendees = Array.isArray(ev.attendees) ? ev.attendees : [];
  const body = {
    attendees: [...attendees, { email: String(botEmail).toLowerCase() }],
    extendedProperties: { private: { ...(ev.extendedProperties?.private || {}), [GUEST_MARK]: '1' } },
  };
  const put = await fetchImpl(`${base}?sendUpdates=none`, {
    method: 'PATCH', headers: { ...auth, 'Content-Type': 'application/json', 'If-Match': ev.etag },
    body: JSON.stringify(body), signal: AbortSignal.timeout(8000),
  });
  if (put.status === 412) return { ok: false, reason: 'changed' };
  return put.ok ? { ok: true } : { ok: false, reason: `patch_${put.status}` };
}

// Who is this person, for this feature. Never throws: a lookup error means "do nothing" (and not the bot account).
export async function loadBotGuestContext(userId, { database = sb, env = process.env } = {}) {
  const botEmail = botGuestEmail(env);
  try {
    const [u] = (await database(`app_users?id=eq.${enc(userId)}&select=email,policy`)) || [];
    const email = String(u?.email || '').toLowerCase();
    if (email && email === botEmail) return { botAccount: true, botEmail };
    if (!email || !botGuestEnabled(u?.policy)) return { botAccount: false, botEmail, email, enabled: false, granted: false };
    const [t] = (await database(`oauth_tokens?user_id=eq.${enc(userId)}&provider=eq.google&select=scope`)) || [];
    return { botAccount: false, botEmail, email, enabled: true, granted: grantsEventWrite(t?.scope) };
  } catch {
    return { botAccount: false, botEmail, enabled: false, granted: false };
  }
}

// Invite the notetaker to this person's qualifying upcoming events. Never throws, never affects the caller.
export async function ensureBotGuests(userId, events, ctx, { getToken = getValidToken, fetchImpl = fetch, now = Date.now(), log = console.error } = {}) {
  const out = { invited: 0, failed: 0 };
  try {
    if (!ctx || ctx.botAccount || !ctx.enabled || !ctx.granted) return out;
    const todo = (events || []).filter((e) => inviteDecision(e, { userEmail: ctx.email, botEmail: ctx.botEmail, now }) === 'invite')
      .slice(0, MAX_INVITES_PER_RUN);
    if (!todo.length) return out;
    const token = await getToken(userId);
    if (!token) return out;
    for (const e of todo) {
      let r;
      try { r = await inviteBotToEvent(token, e, { userEmail: ctx.email, botEmail: ctx.botEmail, now, fetchImpl }); }
      catch (error) { r = { ok: false, reason: error?.name || 'error' }; }
      if (r.ok) { out.invited++; continue; }
      out.failed++;
      log('[bot-guest] not invited:', r.reason);
      if (r.reason === 'patch_401' || r.reason === 'patch_403' || r.reason === 'get_401' || r.reason === 'get_403') break; // no write access: stop this round
    }
  } catch (error) {
    log('[bot-guest] error:', error?.name || 'error');
  }
  return out;
}
