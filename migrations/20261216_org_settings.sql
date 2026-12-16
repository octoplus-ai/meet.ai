-- Company admin console (api/org-admin.js): one jsonb with the company's own settings, edited by its admins.
-- Shape (api/lib/org-settings.js normalizes every write):
--   { downloadsDefault: bool, externalSharing: bool, folderMode: 'ai'|'manual',
--     folders: [{ id, name, teams: [teamId] }], teams: [{ id, name, members: [email] }],
--     members: { "<email>": { download: bool } }, removed: [email],
--     driveExport: { enabled, sharedDriveId, shareAttendees } }
-- settings_version: compare-and-set counter (api/lib/org-access.js updateSettings), bumped on every settings write.
-- meetings.org_folder_id: the company folder (settings.folders[].id) a meeting is filed in, manual folder mode only.
--   It is what gives that folder's teams read access; the personal folder/folders columns never do.
-- The app tolerates running before this migration (settings read as {}), but apply it before turning anything on.
-- Idempotent. Service-role only, like the rest of the organizations and meetings tables.

alter table public.organizations add column if not exists settings jsonb not null default '{}'::jsonb;
alter table public.organizations drop constraint if exists organizations_settings_object;
alter table public.organizations add constraint organizations_settings_object check (jsonb_typeof(settings) = 'object');
alter table public.organizations add column if not exists settings_version integer not null default 0;

alter table public.meetings add column if not exists org_folder_id text;
alter table public.meetings drop constraint if exists meetings_org_folder_id_format;
alter table public.meetings add constraint meetings_org_folder_id_format check (org_folder_id is null or org_folder_id ~ '^f_[a-z0-9]{6,24}$');
create index if not exists meetings_org_folder_id_idx on public.meetings (org_folder_id, start_time desc) where org_folder_id is not null;
