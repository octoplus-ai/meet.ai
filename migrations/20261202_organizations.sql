-- Company (organization) accounts: a white-labeled OctoMeet per company.
-- An internal admin creates the organization (name + email domains + admin emails). Anyone who signs in
-- with one of its domains joins it automatically. The org admin names the notetaker bot and uploads the
-- logo on first login; every member's bot then joins meetings with that name and the app shows the logo.
-- Idempotent. Service-role only (RLS on, no policies), like the other server tables.

create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  bot_name text check (bot_name is null or char_length(bot_name) between 2 and 60),
  logo_data text,                         -- validated data URL (png/jpeg/webp, <= 256 KB)
  logo_version integer not null default 0,
  domains text[] not null default '{}',   -- lowercase email domains, e.g. {acme.com}
  admin_emails text[] not null default '{}',
  setup_done boolean not null default false,
  created_by uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists organizations_domains_idx on public.organizations using gin (domains);

alter table public.app_users add column if not exists org_id uuid references public.organizations(id) on delete set null;
alter table public.app_users add column if not exists org_role text check (org_role is null or org_role in ('admin', 'member'));
create index if not exists app_users_org_idx on public.app_users (org_id);

alter table public.organizations enable row level security;
revoke all on public.organizations from public, anon, authenticated;
