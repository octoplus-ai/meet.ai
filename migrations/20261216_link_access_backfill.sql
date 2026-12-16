-- Link access levels for the meeting link (meetings.share_token), Google Docs style (api/lib/link-access.js):
--   'restricted' (default)  only people with access (owner, people it was shared with by email, company admins
--                           and team readers), after signing in with Google
--   'org'                   anyone in the owner's company who signs in with Google
--   'public'                anyone with the link
-- New links are written 'restricted' together with the token (api/lib/share.js ensureShareToken).
--
-- Backfill: links copied before link levels existed have a share_token and no link_access. Until this runs, the
-- code reads that null as public (linkLevel in api/lib/link-access.js and adaptReal in src/App.jsx); this makes
-- it explicit. Idempotent: only rows still null are touched, and the constraint is recreated.
-- TODO(link-access-backfill): after this ran in production, drop the null fallback in linkLevel and adaptReal.

update public.meetings
   set link_access = 'public'
 where share_token is not null
   and link_access is null;

alter table public.meetings drop constraint if exists meetings_link_access_values;
alter table public.meetings add constraint meetings_link_access_values
  check (link_access is null or link_access in ('restricted', 'org', 'public'));
