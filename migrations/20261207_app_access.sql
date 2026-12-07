-- Pilot access list: who may sign in besides the built-in accounts, internal staff and members of a
-- registered company. An internal admin manages it in Configuración > Empresas > Acceso al piloto.
-- entry = a full email (ana@acme.com) or a whole domain (@acme.com); plan = the plan a NEW account
-- starts with (free or pro). Idempotent. Service-role only (RLS on, no policies), like the other server tables.

create table if not exists public.app_access (
  entry text primary key check (
    entry = lower(entry) and char_length(entry) <= 254
    and (entry ~ '^[a-z0-9._%+''-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$' or entry ~ '^@[a-z0-9-]+(\.[a-z0-9-]+)+$')
  ),
  plan text not null default 'free' check (plan in ('free', 'pro')),
  note text check (note is null or char_length(note) <= 120),
  added_by uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.app_access enable row level security;
revoke all on public.app_access from public, anon, authenticated;
