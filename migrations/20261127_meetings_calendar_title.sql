-- Last Google Calendar title adopted for a meeting (see api/lib/calendar-title.js).
-- A calendar rename updates meetings.title only when the calendar title differs from this value,
-- so a manual rename inside OctoMeet survives until the calendar title changes again.
-- Applied to production on 2026-11-27 (migration "add_meetings_calendar_title"). Idempotent.
alter table public.meetings add column if not exists calendar_title text;
