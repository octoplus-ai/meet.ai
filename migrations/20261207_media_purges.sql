-- Files waiting to be physically deleted after a meeting or an account is deleted (api/lib/media-purge.js):
-- R2 bucket R2_BUCKET (recordings/<owner>/<meeting>*, private/<owner>/<meeting>/, recovery/<owner>/<meeting>/)
-- and, in storage_paths, legacy Supabase Storage covers ("covers/<name>").
-- Deleting a meeting or an account queues a row here BEFORE deleting the database rows, so a crash in between
-- cannot leave files behind; the request then purges right away and the auto-join cron retries failures,
-- recording attempts and the last error. meeting_id null = sweep the owner's folders (account deletion).
-- No foreign keys on purpose: the user and the meeting are already gone when the purge runs.
-- Idempotent. Service-role only (RLS on, no policies).

create table if not exists public.media_purges (
  id bigint generated always as identity primary key,
  owner_user_id uuid not null,
  meeting_id uuid,
  reason text not null check (reason in ('meeting_deleted', 'account_deleted')),
  storage_paths text[] not null default '{}' check (cardinality(storage_paths) <= 20),
  attempts integer not null default 0,
  last_error text check (last_error is null or char_length(last_error) <= 200),
  created_at timestamptz not null default now(),
  next_attempt_at timestamptz not null default now()
);

create index if not exists media_purges_due on public.media_purges (next_attempt_at);

alter table public.media_purges enable row level security;
revoke all on public.media_purges from public, anon, authenticated;
