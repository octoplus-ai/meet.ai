// Google OAuth scopes. Everyone signs in with the minimum: identity + read-only Calendar (detect the meetings
// to record). The extra scopes are only requested from internal staff and the bot mailbox (?perm=full):
// calendar.events lets OctoMeet add its note and the report link to events; gmail.send lets the bot mailbox
// (the official sender of meeting emails) send them. The Meet Media API scopes are gone: Google retires
// that API on 2027-01-15 and the bot does the capture.
export const GOOGLE_BASE_SCOPES = Object.freeze([
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/calendar.readonly",
]);

export const GOOGLE_FULL_SCOPES = Object.freeze([
  ...GOOGLE_BASE_SCOPES,
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/gmail.send",
]);

// ?perm=invite ("modo Read.ai", api/lib/bot-guest.js): an INCREMENTAL grant of calendar.events only, so OctoMeet can add
// the notetaker as a guest to the meetings the person organizes. No gmail.send. include_granted_scopes keeps the rest.
export const GOOGLE_INVITE_SCOPES = Object.freeze([
  ...GOOGLE_BASE_SCOPES,
  "https://www.googleapis.com/auth/calendar.events",
]);

// Any of these lets OctoMeet list the user's events, which auto-join needs. Google's consent screen lets people
// leave the Calendar box unticked: the sign-in still works, but no meeting is ever detected or joined.
const CALENDAR_READ_SCOPES = new Set([
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar",
]);
export const grantsCalendarRead = (scope) => String(scope || "").split(/\s+/).some((s) => CALENDAR_READ_SCOPES.has(s));
