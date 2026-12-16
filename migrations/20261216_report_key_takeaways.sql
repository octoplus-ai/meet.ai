-- Key takeaways (3-5 bullets) for each report. Nullable: reports written before this stay without it and
-- the app hides the section. Idempotent.
alter table public.reports add column if not exists key_takeaways jsonb;
alter table public.reports drop constraint if exists reports_key_takeaways_array;
alter table public.reports add constraint reports_key_takeaways_array
  check (key_takeaways is null or jsonb_typeof(key_takeaways) = 'array');
