-- Existing-schema hardening only, not a guessed bootstrap schema. Duplicate identity/cache
-- rows intentionally abort the transaction and require review before retrying this migration.
BEGIN;
CREATE UNIQUE INDEX IF NOT EXISTS reports_meeting_unique ON public.reports (meeting_id);
CREATE UNIQUE INDEX IF NOT EXISTS sessions_token_unique ON public.sessions (token);
CREATE UNIQUE INDEX IF NOT EXISTS app_users_email_normalized_unique ON public.app_users (lower(email));
CREATE INDEX IF NOT EXISTS sessions_expiry ON public.sessions (expires_at);
CREATE INDEX IF NOT EXISTS meetings_owner_created ON public.meetings (user_id, created_at DESC);
DO $$
DECLARE v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['app_users','sessions','oauth_tokens','meetings','reports','artifacts','share_otps','bot_jobs']
  LOOP
    IF to_regclass('public.' || v_table) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', v_table);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', v_table);
  END LOOP;
END;
$$;
COMMIT;
