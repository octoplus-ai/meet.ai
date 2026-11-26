-- Upgrade migration for the existing OctoMeet schema. Review/backup and apply in staging
-- first. Never run from app startup. app_users and artifacts must already exist.
BEGIN;

CREATE TABLE public.ai_budget_days (
  subject text NOT NULL,
  day date NOT NULL,
  units bigint NOT NULL DEFAULT 0 CHECK (units >= 0),
  PRIMARY KEY (subject, day)
);
CREATE TABLE public.ai_budget_events (
  id uuid PRIMARY KEY,
  user_id text NOT NULL,
  scope text NOT NULL,
  units bigint NOT NULL CHECK (units >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_budget_events_burst ON public.ai_budget_events (user_id, scope, created_at);
CREATE INDEX ai_budget_events_retention ON public.ai_budget_events (created_at);
CREATE TABLE public.ai_quota_reservations (
  id uuid PRIMARY KEY,
  user_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('doc','deck','deck_img')),
  akey text NOT NULL,
  month text NOT NULL CHECK (month ~ '^[0-9]{4}-[0-9]{2}$'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','committed','released','expired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '10 minutes'),
  finished_at timestamptz
);
CREATE UNIQUE INDEX ai_quota_one_pending_artifact ON public.ai_quota_reservations (user_id, kind, akey) WHERE status = 'pending';
CREATE INDEX ai_quota_expiry ON public.ai_quota_reservations (expires_at, user_id) WHERE status = 'pending';
CREATE INDEX ai_quota_retention ON public.ai_quota_reservations (finished_at) WHERE status <> 'pending';
-- Required for atomic upsert. Duplicates abort migration; do not silently delete customer data.
CREATE UNIQUE INDEX IF NOT EXISTS artifacts_owner_kind_key_unique ON public.artifacts (user_id, kind, akey);
CREATE UNIQUE INDEX IF NOT EXISTS app_users_id_text_unique ON public.app_users ((id::text));

ALTER TABLE public.ai_budget_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_budget_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_quota_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_budget_days, public.ai_budget_events, public.ai_quota_reservations FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.ai_budget_days, public.ai_budget_events, public.ai_quota_reservations TO service_role;

CREATE FUNCTION public.ai_take_budget(p_user_id text, p_scope text, p_max_per_minute integer,
  p_units bigint, p_user_daily_limit bigint, p_global_daily_limit bigint, p_request_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_day date := timezone('UTC', now())::date;
  v_global bigint;
  v_user bigint;
  v_previous public.ai_budget_events%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR length(p_user_id) NOT BETWEEN 1 AND 200 OR p_scope IS NULL OR length(p_scope) NOT BETWEEN 1 AND 50
    OR p_max_per_minute IS NULL OR p_units IS NULL OR p_user_daily_limit IS NULL OR p_global_daily_limit IS NULL
    OR p_max_per_minute NOT BETWEEN 1 AND 1000 OR p_units < 0 OR p_units > 1000000
    OR p_user_daily_limit < 1 OR p_global_daily_limit < 1 OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'Invalid budget arguments';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_users WHERE id::text = p_user_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_authenticated');
  END IF;
  -- One short transaction serializes global admission. Never hold this lock across provider work.
  PERFORM pg_catalog.pg_advisory_xact_lock(186944, 1);
  SELECT * INTO v_previous FROM public.ai_budget_events WHERE id = p_request_id;
  IF FOUND THEN
    IF v_previous.user_id <> p_user_id OR v_previous.scope <> p_scope OR v_previous.units <> p_units THEN
      RAISE EXCEPTION 'Budget idempotency conflict';
    END IF;
    RETURN jsonb_build_object('ok', true, 'duplicate', true);
  END IF;
  IF (SELECT count(*) FROM public.ai_budget_events WHERE user_id = p_user_id AND scope = p_scope AND created_at > now() - interval '1 minute') >= p_max_per_minute THEN
    RETURN jsonb_build_object('ok', false, 'error', 'rate_limited');
  END IF;
  SELECT units INTO v_global FROM public.ai_budget_days WHERE subject = 'global' AND day = v_day;
  SELECT units INTO v_user FROM public.ai_budget_days WHERE subject = 'user:' || p_user_id AND day = v_day;
  IF p_units > 0 AND (coalesce(v_global, 0) + p_units > p_global_daily_limit OR coalesce(v_user, 0) + p_units > p_user_daily_limit) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'budget_exhausted');
  END IF;
  INSERT INTO public.ai_budget_days AS b (subject, day, units) VALUES ('global', v_day, p_units)
    ON CONFLICT (subject, day) DO UPDATE SET units = b.units + excluded.units;
  INSERT INTO public.ai_budget_days AS b (subject, day, units) VALUES ('user:' || p_user_id, v_day, p_units)
    ON CONFLICT (subject, day) DO UPDATE SET units = b.units + excluded.units;
  INSERT INTO public.ai_budget_events (id, user_id, scope, units) VALUES (p_request_id, p_user_id, p_scope, p_units);
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- All reservation paths acquire the app_users row first, then reservation rows, in that order.
CREATE FUNCTION public.ai_expire_quota(p_user_id text) RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_res public.ai_quota_reservations%ROWTYPE; v_count integer := 0;
BEGIN
  PERFORM 1 FROM public.app_users WHERE id::text = p_user_id FOR UPDATE;
  FOR v_res IN SELECT * FROM public.ai_quota_reservations
    WHERE user_id = p_user_id AND status = 'pending' AND expires_at <= now() FOR UPDATE
  LOOP
    UPDATE public.app_users SET usage = jsonb_set(coalesce(usage, '{}'::jsonb), ARRAY[v_res.month],
      coalesce(usage->v_res.month, '{}'::jsonb) || jsonb_build_object(v_res.kind,
        greatest(0, coalesce((usage #>> ARRAY[v_res.month, v_res.kind])::bigint, 0) - 1)), true)
      WHERE id::text = p_user_id;
    UPDATE public.ai_quota_reservations SET status = 'expired', finished_at = now() WHERE id = v_res.id;
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$$;

CREATE FUNCTION public.ai_reserve_quota(p_user_id text, p_kind text, p_akey text, p_caps jsonb, p_reservation_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_user public.app_users%ROWTYPE;
  v_res public.ai_quota_reservations%ROWTYPE;
  v_plan text;
  v_month text := to_char(timezone('UTC', now()), 'YYYY-MM');
  v_cap bigint;
  v_used bigint;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('doc','deck','deck_img') OR p_akey IS NULL OR length(p_akey) NOT BETWEEN 1 AND 200
    OR p_reservation_id IS NULL OR jsonb_typeof(p_caps) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid reservation'; END IF;
  PERFORM public.ai_expire_quota(p_user_id);
  SELECT * INTO v_user FROM public.app_users WHERE id::text = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_authenticated'); END IF;
  SELECT * INTO v_res FROM public.ai_quota_reservations WHERE id = p_reservation_id;
  IF FOUND THEN
    IF v_res.user_id <> p_user_id OR v_res.kind <> p_kind OR v_res.akey <> p_akey THEN RAISE EXCEPTION 'Reservation idempotency conflict'; END IF;
    RETURN jsonb_build_object('ok', v_res.status = 'pending', 'reservationId', v_res.id, 'error', CASE WHEN v_res.status <> 'pending' THEN 'generation_expired' ELSE NULL END);
  END IF;
  v_plan := lower(coalesce(v_user.plan, 'free'));
  IF v_plan IN ('internal','unlimited') THEN v_plan := 'enterprise'; END IF;
  IF v_plan NOT IN ('free','starter','pro','business','enterprise') THEN v_plan := 'free'; END IF;
  IF NOT (p_caps ? v_plan) THEN RAISE EXCEPTION 'Missing plan definition'; END IF;
  IF v_user.usage IS NOT NULL AND jsonb_typeof(v_user.usage) <> 'object' THEN RAISE EXCEPTION 'Invalid quota state'; END IF;
  IF v_user.usage ? v_month AND jsonb_typeof(v_user.usage->v_month) <> 'object' THEN RAISE EXCEPTION 'Invalid quota month'; END IF;
  v_cap := (p_caps->>v_plan)::bigint; -- NULL represents the existing unlimited plan.
  v_used := coalesce((v_user.usage #>> ARRAY[v_month, p_kind])::bigint, 0);
  IF v_used < 0 OR v_cap < 0 THEN RAISE EXCEPTION 'Invalid quota state'; END IF;
  IF v_cap IS NOT NULL AND v_used >= v_cap THEN
    RETURN jsonb_build_object('ok', false, 'error', CASE WHEN v_cap = 0 THEN 'upgrade_required' ELSE 'limit' END, 'used', v_used, 'cap', v_cap);
  END IF;
  IF EXISTS (SELECT 1 FROM public.ai_quota_reservations WHERE user_id = p_user_id AND kind = p_kind AND akey = p_akey AND status = 'pending') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'generation_in_progress');
  END IF;
  INSERT INTO public.ai_quota_reservations (id, user_id, kind, akey, month) VALUES (p_reservation_id, p_user_id, p_kind, p_akey, v_month);
  UPDATE public.app_users SET usage = jsonb_set(coalesce(usage, '{}'::jsonb), ARRAY[v_month],
    coalesce(usage->v_month, '{}'::jsonb) || jsonb_build_object(p_kind, v_used + 1), true) WHERE id = v_user.id;
  RETURN jsonb_build_object('ok', true, 'reservationId', p_reservation_id, 'used', v_used + 1, 'cap', v_cap);
END;
$$;

CREATE FUNCTION public.ai_release_quota(p_user_id text, p_reservation_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_res public.ai_quota_reservations%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.app_users WHERE id::text = p_user_id FOR UPDATE;
  SELECT * INTO v_res FROM public.ai_quota_reservations WHERE id = p_reservation_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false); END IF;
  IF v_res.status = 'pending' THEN
    UPDATE public.app_users SET usage = jsonb_set(coalesce(usage, '{}'::jsonb), ARRAY[v_res.month],
      coalesce(usage->v_res.month, '{}'::jsonb) || jsonb_build_object(v_res.kind,
        greatest(0, coalesce((usage #>> ARRAY[v_res.month, v_res.kind])::bigint, 0) - 1)), true)
      WHERE id::text = p_user_id;
    UPDATE public.ai_quota_reservations SET status = 'released', finished_at = now() WHERE id = v_res.id;
  END IF;
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE FUNCTION public.ai_commit_artifact(p_user_id text, p_reservation_id uuid, p_payload jsonb, p_meta jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_res public.ai_quota_reservations%ROWTYPE; v_user public.app_users%ROWTYPE;
  v_meeting record; v_ids text[]; v_count integer := 0;
BEGIN
  PERFORM public.ai_expire_quota(p_user_id);
  SELECT * INTO v_user FROM public.app_users WHERE id::text = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false); END IF;
  SELECT * INTO v_res FROM public.ai_quota_reservations WHERE id = p_reservation_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_res.status NOT IN ('pending','committed') THEN RETURN jsonb_build_object('ok', false); END IF;
  IF v_res.status = 'committed' THEN RETURN jsonb_build_object('ok', true, 'duplicate', true); END IF;
  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR jsonb_typeof(p_meta) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid artifact'; END IF;
  IF jsonb_typeof(p_meta->'meetingIds') IS DISTINCT FROM 'array' OR jsonb_array_length(p_meta->'meetingIds') NOT BETWEEN 1 AND 12 THEN RAISE EXCEPTION 'Invalid artifact meetings'; END IF;
  SELECT array_agg(DISTINCT value) INTO v_ids FROM jsonb_array_elements_text(p_meta->'meetingIds');
  -- A deleted/marked meeting must never be resurrected by an in-flight generation.
  -- Lock in stable order so a concurrent deletion either sees the saved artifact or wins first.
  FOR v_meeting IN SELECT id FROM public.meetings WHERE user_id = v_user.id AND id::text = ANY(v_ids)
    AND status = 'done' AND coalesce(stage_info->'deletion', 'null'::jsonb) = 'null'::jsonb ORDER BY id FOR UPDATE
  LOOP v_count := v_count + 1; END LOOP;
  IF v_count <> cardinality(v_ids) THEN RETURN jsonb_build_object('ok', false); END IF;
  INSERT INTO public.artifacts (user_id, kind, akey, payload, meta, updated_at)
    VALUES (v_user.id, v_res.kind, v_res.akey, p_payload, p_meta, now())
    ON CONFLICT (user_id, kind, akey) DO UPDATE SET payload = excluded.payload, meta = excluded.meta, updated_at = excluded.updated_at;
  UPDATE public.ai_quota_reservations SET status = 'committed', finished_at = now() WHERE id = v_res.id;
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE FUNCTION public.ai_limits_maintenance() RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_user text; v_reclaimed integer := 0;
BEGIN
  -- Bounded by accounts; subsequent cron runs finish a larger backlog. Reserve also reconciles lazily.
  FOR v_user IN SELECT DISTINCT user_id FROM public.ai_quota_reservations WHERE status = 'pending' AND expires_at <= now() LIMIT 100
  LOOP v_reclaimed := v_reclaimed + public.ai_expire_quota(v_user); END LOOP;
  DELETE FROM public.ai_budget_events WHERE created_at < now() - interval '35 days';
  DELETE FROM public.ai_budget_days WHERE day < (timezone('UTC', now())::date - 35);
  DELETE FROM public.ai_quota_reservations WHERE status <> 'pending' AND finished_at < now() - interval '35 days';
  RETURN jsonb_build_object('ok', true, 'reclaimed', v_reclaimed);
END;
$$;

CREATE FUNCTION public.ai_limits_readiness() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT jsonb_build_object('ok', true, 'schemaVersion', 1,
    'privateCoreTables', (SELECT count(*) = 6 AND bool_and(c.relrowsecurity AND
      NOT pg_catalog.has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE') AND
      NOT pg_catalog.has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE'))
      FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname IN ('app_users','sessions','oauth_tokens','meetings','reports','artifacts')),
    'requiredIndexes', (SELECT count(*) = 9 AND bool_and(i.indisvalid AND i.indisready)
      FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname IN ('artifacts_owner_kind_key_unique','app_users_id_text_unique','reports_meeting_unique',
        'sessions_token_unique','app_users_email_normalized_unique','sessions_expiry','meetings_owner_created','ai_budget_events_burst','ai_quota_one_pending_artifact')),
    'privateTables', (SELECT count(*) = 3 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname IN ('ai_budget_days','ai_budget_events','ai_quota_reservations')) AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname IN ('ai_budget_days','ai_budget_events','ai_quota_reservations') AND
      (NOT c.relrowsecurity OR pg_catalog.has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE') OR pg_catalog.has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE'))),
    'privateFunctions', (SELECT count(*) = 8 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname IN ('ai_take_budget','ai_reserve_quota','ai_release_quota','ai_commit_artifact','ai_expire_quota','ai_limits_maintenance','ai_limits_readiness','ai_save_media_report')) AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname IN ('ai_take_budget','ai_reserve_quota','ai_release_quota','ai_commit_artifact','ai_expire_quota','ai_limits_maintenance','ai_limits_readiness','ai_save_media_report') AND
      (pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') OR pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE'))));
$$;

REVOKE ALL ON FUNCTION public.ai_take_budget(text,text,integer,bigint,bigint,bigint,uuid),
  public.ai_expire_quota(text), public.ai_reserve_quota(text,text,text,jsonb,uuid),
  public.ai_release_quota(text,uuid), public.ai_commit_artifact(text,uuid,jsonb,jsonb),
  public.ai_limits_maintenance(), public.ai_limits_readiness() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_take_budget(text,text,integer,bigint,bigint,bigint,uuid),
  public.ai_expire_quota(text), public.ai_reserve_quota(text,text,text,jsonb,uuid),
  public.ai_release_quota(text,uuid), public.ai_commit_artifact(text,uuid,jsonb,jsonb),
  public.ai_limits_maintenance(), public.ai_limits_readiness() TO service_role;
COMMIT;
