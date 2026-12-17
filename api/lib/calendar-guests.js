// Pure helpers shared by api/lib/google.js (the calendar feed) and api/lib/bot-guest.js (the notetaker as a guest).
export const GUEST_MARK = 'octomeetBotGuest';
export const CALENDAR_EVENTS_SCOPE = 'https://www.googleapis.com/auth/calendar.events';
const EVENT_WRITE_SCOPES = new Set([CALENDAR_EVENTS_SCOPE, 'https://www.googleapis.com/auth/calendar']);

// The notetaker's Google account: the one the Meet worker signs in with (also the report mailbox).
export const botGuestEmail = (env = process.env) =>
  String(env.BOT_GUEST_EMAIL || env.BOT_SENDER_EMAIL || 'octomeetnotetaker@gmail.com').trim().toLowerCase();
// Did the person grant calendar event writes (?perm=invite or ?perm=full)?
export const grantsEventWrite = (scope) => String(scope || '').split(/\s+/).some((s) => EVENT_WRITE_SCOPES.has(s));
// policy.botGuest: on unless explicitly false.
export const botGuestEnabled = (policy) => !(policy && typeof policy === 'object' && !Array.isArray(policy) && policy.botGuest === false);

// The guest-related fields of a raw Calendar API event.
export function guestFieldsOf(e) {
  return {
    organizerSelf: !!e?.organizer?.self,
    guests: (Array.isArray(e?.attendees) ? e.attendees : []).slice(0, 500).map((a) => String(a?.email || '').toLowerCase()).filter(Boolean),
    hangoutLink: typeof e?.hangoutLink === 'string' ? e.hangoutLink : null,
    guestMark: e?.extendedProperties?.private?.[GUEST_MARK] === '1',
  };
}
