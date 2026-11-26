-- Upgrade only. Requires existing meetings/reports schema and UNIQUE reports(meeting_id)
-- from migration 002. Partial upserts preserve existing report fields and table defaults.
BEGIN;
CREATE FUNCTION public.ai_save_media_report(p_user_id text, p_meeting_id text, p_report jsonb, p_patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_meeting public.meetings%ROWTYPE; v_report jsonb; v_patch jsonb;
  v_fields text[]; v_field text; v_columns text; v_values text; v_updates text;
BEGIN
  IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR (p_report IS NOT NULL AND jsonb_typeof(p_report) IS DISTINCT FROM 'object') THEN RAISE EXCEPTION 'Invalid report delivery'; END IF;
  PERFORM 1 FROM public.app_users WHERE id::text=p_user_id FOR KEY SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false); END IF;
  SELECT * INTO v_meeting FROM public.meetings WHERE id::text = p_meeting_id AND user_id::text = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_meeting.status = 'skipped' OR coalesce(v_meeting.stage_info->'deletion','null'::jsonb) <> 'null'::jsonb THEN RETURN jsonb_build_object('ok',false); END IF;
  v_patch := p_patch;
  IF v_patch ? 'status' AND coalesce(v_patch->>'status','') NOT IN ('processing','done','error') THEN RAISE EXCEPTION 'Invalid delivery status'; END IF;
  -- Payloads may only reference this meeting's canonical private objects, never arbitrary URLs.
  IF v_patch ? 'recording_url' AND v_patch->>'recording_url' IS NOT NULL AND v_patch->>'recording_url' NOT IN
    ('r2:private/'||p_user_id||'/'||p_meeting_id||'/recording.mp4','r2:private/'||p_user_id||'/'||p_meeting_id||'/recording.webm') THEN RAISE EXCEPTION 'Invalid recording reference'; END IF;
  IF v_patch ? 'cover_url' AND v_patch->>'cover_url' IS NOT NULL AND v_patch->>'cover_url' <> 'r2:private/'||p_user_id||'/'||p_meeting_id||'/cover.jpg' THEN RAISE EXCEPTION 'Invalid cover reference'; END IF;
  IF v_patch ? 'stage_info' THEN
    IF jsonb_typeof(v_patch->'stage_info') IS DISTINCT FROM 'object' OR v_patch->'stage_info' ? 'deletion' THEN RAISE EXCEPTION 'Invalid delivery stage'; END IF;
    v_patch := jsonb_set(v_patch,'{stage_info}',coalesce(v_meeting.stage_info,'{}'::jsonb)||(v_patch->'stage_info'));
  END IF;
  FOR v_field IN SELECT jsonb_object_keys(v_patch) LOOP
    IF v_field NOT IN ('status','status_synced_at','error','recording_url','recording_id','cover_url','duration_min','end_time','participants','capture_mode','calendar_event_id','stage_info') THEN RAISE EXCEPTION 'Invalid meeting delivery field'; END IF;
  END LOOP;
  IF p_report IS NOT NULL THEN
    v_report := p_report || jsonb_build_object('meeting_id',v_meeting.id,'user_id',v_meeting.user_id);
    FOR v_field IN SELECT jsonb_object_keys(v_report) LOOP
      IF v_field NOT IN ('meeting_id','user_id','summary','action_items','next_steps','key_questions','topics','chapters','highlights','coaching','participants','sentiment_timeline','sentiment_label','transcript','scores','read_score','category','report_version','subtitles') THEN RAISE EXCEPTION 'Invalid report field'; END IF;
    END LOOP;
    SELECT array_agg(key ORDER BY key) INTO v_fields FROM jsonb_object_keys(v_report) AS key;
    SELECT string_agg(format('%I',field),','),string_agg(format('x.%I',field),','),
      string_agg(format('%I=excluded.%I',field,field),',') FILTER (WHERE field <> 'meeting_id')
      INTO v_columns,v_values,v_updates FROM unnest(v_fields) AS field;
    EXECUTE format('INSERT INTO public.reports (%s) SELECT %s FROM jsonb_populate_record(NULL::public.reports,$1) AS x ON CONFLICT (meeting_id) DO UPDATE SET %s',v_columns,v_values,v_updates) USING v_report;
  END IF;
  IF v_patch <> '{}'::jsonb THEN
    SELECT string_agg(format('%I=x.%I',key,key),',') INTO v_updates FROM jsonb_object_keys(v_patch) AS key;
    EXECUTE format('UPDATE public.meetings AS m SET %s FROM jsonb_populate_record(NULL::public.meetings,$1) AS x WHERE m.id::text=$2 AND m.user_id::text=$3',v_updates) USING v_patch,p_meeting_id,p_user_id;
  END IF;
  RETURN jsonb_build_object('ok',true);
END;
$$;
REVOKE ALL ON FUNCTION public.ai_save_media_report(text,text,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ai_save_media_report(text,text,jsonb,jsonb) TO service_role;
COMMIT;
