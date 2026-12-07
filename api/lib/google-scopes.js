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
