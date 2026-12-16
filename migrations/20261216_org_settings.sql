-- Company admin console (api/org-admin.js): one jsonb with the company's own settings, edited by its admins.
-- Shape (api/lib/org-settings.js normalizes every write):
--   { downloadsDefault: bool, externalSharing: bool, folderMode: 'ai'|'manual',
--     folders: [{ id, name, teams: [teamId] }], teams: [{ id, name, members: [email] }],
--     members: { "<email>": { download: bool } }, removed: [email],
--     driveExport: { enabled, sharedDriveId, shareAttendees } }
-- Idempotent. Service-role only, like the rest of the organizations table.

alter table public.organizations add column if not exists settings jsonb not null default '{}'::jsonb;
alter table public.organizations drop constraint if exists organizations_settings_object;
alter table public.organizations add constraint organizations_settings_object check (jsonb_typeof(settings) = 'object');
