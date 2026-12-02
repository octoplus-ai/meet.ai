-- Octo Live Coach (premium add-on, NOT included in any plan).
-- Entitlement: app_users.addons contains 'live_coach' (or the account is internal, see api/lib/internal-plan.js).
-- The bot worker streams finished transcript turns to /api/live/bot; the app analyzes them with Claude
-- and the owner sees transcript + recommendations live in the meeting page (/api/live/feed).
-- Idempotent. Service-role only (RLS on, no policies), like the other server tables.

alter table public.app_users add column if not exists addons text[] not null default '{}';

create table if not exists public.live_sessions (
  meeting_id uuid primary key references public.meetings(id) on delete cascade,
  user_id uuid not null references public.app_users(id) on delete cascade,
  status text not null default 'live' check (status in ('live', 'ended')),
  summary text not null default '',
  last_seq integer not null default -1,
  deep_seq integer not null default -1,
  tick_at timestamptz,
  deep_at timestamptz,
  ticks integer not null default 0,
  deeps integer not null default 0,
  cost_usd numeric(10, 5) not null default 0,
  asr_seconds integer not null default 0,
  lease_until timestamptz,
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.live_segments (
  meeting_id uuid not null references public.meetings(id) on delete cascade,
  seq integer not null,
  speaker text not null default '',
  text text not null,
  t_ms integer not null default 0,
  created_at timestamptz not null default now(),
  primary key (meeting_id, seq)
);

create table if not exists public.live_insights (
  id bigint generated always as identity primary key,
  meeting_id uuid not null references public.meetings(id) on delete cascade,
  kind text not null,
  priority smallint not null default 2,
  title text not null,
  body text not null default '',
  quote text not null default '',
  source text not null default 'tick' check (source in ('tick', 'deep')),
  feedback text check (feedback in ('up', 'down')),
  created_at timestamptz not null default now()
);
create index if not exists live_insights_meeting_idx on public.live_insights (meeting_id, id);

alter table public.live_sessions enable row level security;
alter table public.live_segments enable row level security;
alter table public.live_insights enable row level security;
revoke all on public.live_sessions, public.live_segments, public.live_insights from public, anon, authenticated;
