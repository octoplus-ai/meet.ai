-- Company accounts, part 2 (2026-12-03):
-- 1) One notetaker per meeting per company. When a second member of the same organization arms a bot
--    for a meeting another member's bot already covers, their row FOLLOWS that one (org_primary_id)
--    instead of dispatching a second bot; when the primary finishes, the report is copied to every
--    follower. The pending feed only arms rows with org_primary_id null.
-- 2) A monthly recording-hour pool per company, counted once per recorded meeting (primaries only),
--    with optional extra hours for one month, a policy for what happens past the pool, the plan every
--    member gets, and the alert / monthly-report bookkeeping.
-- Idempotent. Service-role only, like the other server tables.

alter table public.meetings add column if not exists org_primary_id uuid references public.meetings(id) on delete set null;
create index if not exists meetings_org_primary_idx on public.meetings (org_primary_id) where org_primary_id is not null;

alter table public.organizations add column if not exists hours_pool integer check (hours_pool is null or hours_pool between 1 and 100000);
alter table public.organizations add column if not exists extra_hours integer not null default 0 check (extra_hours between 0 and 100000);
alter table public.organizations add column if not exists extra_hours_month text check (extra_hours_month is null or extra_hours_month ~ '^\d{4}-\d{2}$');
alter table public.organizations add column if not exists overage_policy text not null default 'allow' check (overage_policy in ('allow', 'block'));
alter table public.organizations add column if not exists member_plan text check (member_plan is null or member_plan in ('starter', 'pro', 'business', 'enterprise'));
alter table public.organizations add column if not exists usage_alerts jsonb not null default '{}'::jsonb;  -- {"2026-12": 80} highest alert sent per month
alter table public.organizations add column if not exists usage_report_month text;                        -- last month whose report was sent
