-- READ ONLY. Run as database administrator in the intended staging/production project.
-- Returns schema metadata only, never tokens, emails, transcripts or customer rows.
SELECT table_name, column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name IN
  ('app_users','sessions','oauth_tokens','meetings','reports','artifacts','share_otps','bot_jobs',
   'ai_budget_days','ai_budget_events','ai_quota_reservations','media_deletion_jobs')
ORDER BY table_name, ordinal_position;

-- Required: artifacts UNIQUE(user_id,kind,akey), reports UNIQUE(meeting_id),
-- sessions token uniqueness, meetings primary key, app_users identity uniqueness.
SELECT tablename, indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public' AND tablename IN
  ('app_users','sessions','oauth_tokens','meetings','reports','artifacts','share_otps','bot_jobs',
   'ai_budget_days','ai_budget_events','ai_quota_reservations','media_deletion_jobs')
ORDER BY tablename, indexname;

SELECT c.relname AS table_name, c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r'
ORDER BY c.relname;

SELECT schemaname, tablename, policyname, roles, cmd, qual, with_check
FROM pg_policies WHERE schemaname IN ('public','storage')
ORDER BY schemaname, tablename, policyname;

SELECT table_name, grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public' AND grantee IN ('anon','authenticated')
ORDER BY table_name, grantee, privilege_type;

-- Required: ai_* RPC EXECUTE is service_role only, security invoker, empty search_path.
SELECT p.proname, p.prosecdef AS security_definer, p.proconfig,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute,
  has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_execute
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname LIKE 'ai\_%' ESCAPE '\'
ORDER BY p.proname;
