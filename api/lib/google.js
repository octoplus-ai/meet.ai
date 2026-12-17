// Google Calendar helpers: get a valid (refreshed) access token and list events.
import { sb } from "./supa.js";
import { extractMeetingUrl } from "../../shared/meeting-platform.js";
import { octoMeetNote, withOctoBlock } from "./calendar-note.js";
import { guestFieldsOf } from "./calendar-guests.js";

export async function getValidToken(userId, { timeoutMs = 8000 } = {}) {
  const r = await sb(`oauth_tokens?user_id=eq.${userId}&provider=eq.google&select=*`);
  let tk = r[0];
  if (!tk) return null;
  // Treat a missing expiry as expired (never trust a stale token), and refresh when we can.
  const expired = !tk.expiry || new Date(tk.expiry) <= new Date();
  if (expired && tk.refresh_token) {
    let nt;
    try { nt = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      signal: AbortSignal.timeout(Math.max(1, Math.min(8000, timeoutMs))),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID || "540014435995-d8rb5g8a9c4rv82vo4dtak9eoh3e2ufi.apps.googleusercontent.com",
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        refresh_token: tk.refresh_token,
        grant_type: "refresh_token",
      }),
    }).then((x) => x.json()); }
    catch { console.error("[google] token refresh unavailable"); return null; }
    if (nt.access_token) {
      tk.access_token = nt.access_token;
      await sb(`oauth_tokens?user_id=eq.${userId}&provider=eq.google`, {
        method: "PATCH",
        body: { access_token: nt.access_token, expiry: new Date(Date.now() + (nt.expires_in || 3600) * 1000).toISOString() },
      });
    } else {
      console.error("[google] token refresh failed:", nt.error === 'invalid_grant' ? 'reconnect_required' : 'provider_rejected');
      if (nt.error === 'invalid_grant') {
        // Permanently refused (expired or revoked). Drop the dead refresh token so the app shows "reconnect"
        // (/api/me), and tell the admins ONCE: only the request that actually clears it sends the alert. The
        // expiry filter keeps a fresh sign-in that landed meanwhile from being wiped.
        const cleared = await sb(`oauth_tokens?user_id=eq.${userId}&provider=eq.google&refresh_token=not.is.null&${tk.expiry ? `expiry=eq.${encodeURIComponent(tk.expiry)}` : "expiry=is.null"}&select=user_id`, {
          method: "PATCH", prefer: "return=representation", body: { refresh_token: null },
        }).catch(() => null);
        if (Array.isArray(cleared) && cleared.length) await import("./google-alert.js").then((m) => m.alertGoogleDisconnected(userId)).catch(() => {});
      }
      // Do NOT hand back the stale token: callers treat any truthy token as "connected" and
      // would send doomed 401 requests instead of falling back (e.g. bot sender -> owner Gmail).
      return null;
    }
  } else if (expired) {
    return null; // expired and no refresh token -> effectively disconnected
  }
  return tk.access_token || null;
}

// Adds/updates the OctoMeet block in a calendar event's description. `note` is the HTML block or
// { kind, ...opts } for octoMeetNote. Best-effort: no-ops if write scope is missing or not editable.
export async function annotateEvent(userId, eventId, note) {
  try {
    const token = await getValidToken(userId);
    if (!token || !eventId) return false;
    const base = `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`;
    const ev = await fetch(base, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
    if (!ev || ev.error) return false;
    const block = typeof note === "string" ? note : octoMeetNote(note && note.kind, note || {});
    const r = await fetch(base, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ description: withOctoBlock(ev.description, block) }),
    });
    return r.ok;
  } catch (e) { return false; }
}

// The people ACTUALLY on a meeting's calendar invite: [{email, name, responseStatus, organizer}].
// This is where a participant's email lives (Recall/diarization only gives us names). Filters out
// room/resource attendees; always includes the organizer so the host is never missing. [] on failure.
export async function getEventAttendees(userId, eventId) {
  try {
    const token = await getValidToken(userId);
    if (!token || !eventId) return [];
    const url = `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`;
    const ev = await fetch(url, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
    if (!ev || ev.error) return [];
    const out = (ev.attendees || [])
      .filter((a) => a && a.email && !a.resource)
      .map((a) => ({ email: String(a.email).toLowerCase(), name: a.displayName || "", responseStatus: a.responseStatus || "", organizer: !!a.organizer }));
    const org = ev.organizer && ev.organizer.email;
    if (org && !out.some((a) => a.email === String(org).toLowerCase())) {
      out.push({ email: String(org).toLowerCase(), name: (ev.organizer && ev.organizer.displayName) || "", responseStatus: "accepted", organizer: true });
    }
    return out;
  } catch (e) { return []; }
}

// One event's current title + status, read by id (works for events that already ended).
// null on any failure (no token, no access, timeout).
export async function getEventSummary(userId, eventId) {
  try {
    const token = await getValidToken(userId);
    if (!token || !eventId) return null;
    const url = `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}?fields=id,summary,status`;
    const ev = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(6000) }).then((r) => r.json());
    if (!ev || ev.error) return null;
    return { id: ev.id, summary: ev.summary || "", status: ev.status || "" };
  } catch (e) { return null; }
}

// Events MODIFIED since `sinceMs` (any start time, bounded to -14d..+8d), first page only:
// catches title edits on meetings that already happened. null on failure.
export async function listRecentlyUpdatedEvents(userId, { sinceMs }) {
  try {
    const token = await getValidToken(userId);
    if (!token) return null;
    const now = Date.now();
    const q = new URLSearchParams({
      updatedMin: new Date(sinceMs).toISOString(),
      timeMin: new Date(now - 14 * 86400000).toISOString(),
      timeMax: new Date(now + 8 * 86400000).toISOString(),
      singleEvents: "true", maxResults: "250", fields: "items(id,summary,status)",
    });
    const cal = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${q}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) }).then((r) => r.json());
    if (!cal || cal.error) return null;
    return (cal.items || []).map((e) => ({ id: e.id, summary: e.summary || "", status: e.status || "" }));
  } catch (e) { return null; }
}

// Returns normalized upcoming events in [now, now + days].
export async function listUpcomingEvents(userId, { days = 7 } = {}) {
  const token = await getValidToken(userId);
  if (!token) return { error: "no token", events: [] };
  const now = new Date();
  const max = new Date(now.getTime() + days * 86400000);
  // Include invitations from other organizers, including pending/hidden invitations
  // returned by Google. Do not require organizer.self or an accepted RSVP.
  const base = `https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(now.toISOString())}&timeMax=${encodeURIComponent(max.toISOString())}&maxResults=250&singleEvents=true&orderBy=startTime&showHiddenInvitations=true&showDeleted=false`;
  // Follow nextPageToken: a busy calendar spans multiple pages, and a dropped page means
  // auto-join silently never arms those meetings. Any failed page fails the whole fetch
  // (callers must never treat a partial list as complete). Hard cap at 500 items.
  const items = [];
  let pageToken = null;
  do {
    const cal = await fetch(base + (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""), { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
    if (cal.error) return { error: "calendar auth failed", events: [] };
    items.push(...(cal.items || []));
    pageToken = cal.nextPageToken || null;
  } while (pageToken && items.length < 500);
  const events = items.slice(0, 500).map((e) => ({
    id: e.id,
    title: e.summary || "(no title)",
    start: e.start?.dateTime || e.start?.date,
    end: e.end?.dateTime || e.end?.date,
    meetingUrl: extractMeetingUrl(e),
    attendees: (e.attendees || []).length,
    organizer: e.organizer?.email || null,
    status: e.status || "confirmed",
    selfDeclined: (e.attendees || []).some((a) => a.self && a.responseStatus === "declined"),
    ...guestFieldsOf(e), // organizerSelf, guests, hangoutLink, guestMark: the notetaker-as-guest rules (bot-guest.js)
  }));
  // truncated = the cap cut a pending page: the list is INCOMPLETE. Arming can proceed, but
  // the disarm pass must not treat missing-from-list as cancelled (mass-skip hazard).
  return { events, truncated: !!pageToken, fetchedAt: now.getTime() };
}
