// Keep a meeting's title in step with its Google Calendar event.
//
// The calendar is the source of truth for the title (a meeting created "(no title)" and named
// later must show the new name in its report), but a manual rename inside OctoMeet must survive
// until the CALENDAR title changes again. So we remember the last calendar title we adopted
// (meetings.calendar_title) and only act when the calendar's title is different from it:
// the most recent edit wins, wherever it was made.
import { sb } from "./supa.js";
import { getEventSummary, listRecentlyUpdatedEvents } from "./google.js";

const enc = encodeURIComponent;
export const NO_TITLE = "(no title)";
const PLACEHOLDERS = new Set(["", NO_TITLE, "live meeting", "meeting", "(sin titulo)", "(sin título)"]);
const isPlaceholder = (t) => PLACEHOLDERS.has(String(t || "").trim().toLowerCase());

export function calendarTitleOf(summary) {
  const t = String(summary || "").trim().slice(0, 200);
  return t || NO_TITLE;
}

// Pure decision: the PATCH (or null) that brings `row` in line with the calendar title.
// row: { title, calendar_title, status }
export function titlePatch(row, calendarTitle) {
  if (!row || typeof calendarTitle !== "string") return null;
  const t = calendarTitleOf(calendarTitle);
  const current = String(row.title || "").trim();
  // Never downgrade a real title to the placeholder (an event whose title was cleared, or a
  // payload that carries no summary). Just remember what the calendar says.
  if (isPlaceholder(t) && !isPlaceholder(current)) return row.calendar_title === t ? null : { calendar_title: t };
  if (row.calendar_title == null) {
    // Rows created before calendar_title existed: adopt the calendar title when ours is a
    // placeholder, or while the meeting has not happened yet (nobody hand-renames those);
    // otherwise only start tracking, so an earlier manual rename is not overwritten.
    const adopt = current !== t && (isPlaceholder(current) || ["scheduled", "joining"].includes(row.status));
    return adopt ? { title: t, calendar_title: t } : { calendar_title: t };
  }
  if (row.calendar_title === t) return null; // calendar unchanged: keep any manual rename
  return current === t ? { calendar_title: t } : { title: t, calendar_title: t };
}

// Apply the decision to one meeting row. Returns the meeting's resulting title.
export async function applyCalendarTitle(row, calendarTitle) {
  const patch = titlePatch(row, calendarTitle);
  if (!patch) return row.title;
  await sb(`meetings?id=eq.${enc(row.id)}`, { method: "PATCH", body: patch });
  return patch.title ?? row.title;
}

// Archived re-used events carry a "#<ts>" suffix and no longer belong to a live calendar event.
const liveEventId = (id) => typeof id === "string" && id && !id.includes("#");

// Report time: the event may already have ended (it drops off the upcoming feed at its scheduled
// END), so read it directly by id. Best-effort: any failure keeps the stored title.
export async function refreshTitleFromCalendar(meeting) {
  try {
    if (!meeting || !liveEventId(meeting.calendar_event_id)) return meeting?.title || null;
    const ev = await getEventSummary(meeting.user_id, meeting.calendar_event_id);
    if (!ev || ev.status === "cancelled") return meeting.title || null;
    return await applyCalendarTitle(meeting, ev.summary);
  } catch (e) {
    console.error("[calendar-title] refresh failed", e && (e.message || e));
    return meeting?.title || null;
  }
}

// Calendar push: titles edited AFTER the meeting (past events are not in the upcoming feed).
// One Calendar API call per push, limited to events modified in the last few hours.
export async function syncRecentCalendarTitles(userId, { sinceMs = Date.now() - 6 * 3600000 } = {}) {
  const events = await listRecentlyUpdatedEvents(userId, { sinceMs });
  if (!events || !events.length) return { updated: 0 };
  const byId = new Map(events.filter((e) => liveEventId(e.id) && e.status !== "cancelled").map((e) => [e.id, e]));
  if (!byId.size) return { updated: 0 };
  const ids = [...byId.keys()].slice(0, 100);
  const inList = ids.map((i) => enc(`"${i.replace(/"/g, "")}"`)).join(",");
  const rows = await sb(`meetings?user_id=eq.${enc(userId)}&calendar_event_id=in.(${inList})&select=id,title,calendar_title,status,calendar_event_id`);
  let updated = 0;
  for (const row of rows || []) {
    const ev = byId.get(row.calendar_event_id);
    if (!ev) continue;
    const before = row.title;
    if ((await applyCalendarTitle(row, ev.summary)) !== before) updated++;
  }
  return { updated };
}
