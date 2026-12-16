-- Link access levels for the meeting link (meetings.share_token), Google Docs style (api/lib/link-access.js):
--   'restricted' (default)  only people with access (owner, people it was shared with by email, company admins
--                           and team readers), after signing in with Google
--   'org'                   anyone in the owner's company who signs in with Google
--   'public'                anyone with the link
-- New links are written 'restricted' together with the token (api/lib/share.js ensureShareToken).
--
-- Backfill: links copied before link levels existed have a share_token and no link_access. The server has read
-- that null as not public since 153e856 (2026-10-30), and the code reads it as restricted; this makes it explicit,
-- so the owner's screen shows the level the server enforces. Idempotent: only rows still null are touched, and the
-- constraint is recreated.

update public.meetings
   set link_access = 'restricted'
 where share_token is not null
   and link_access is null;

alter table public.meetings drop constraint if exists meetings_link_access_values;
alter table public.meetings add constraint meetings_link_access_values
  check (link_access is null or link_access in ('restricted', 'org', 'public'));
