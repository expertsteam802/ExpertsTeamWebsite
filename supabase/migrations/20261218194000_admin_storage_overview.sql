-- Aggregate admin storage metrics in the database instead of downloading every file row.
CREATE OR REPLACE FUNCTION public.admin_get_storage_overview()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_result jsonb;
BEGIN
  IF v_user_id IS NULL OR NOT (
    public.has_role(v_user_id, 'admin'::public.app_role)
    OR public.has_role(v_user_id, 'creator'::public.app_role)
  ) THEN
    RAISE EXCEPTION 'Not authorized to view storage overview.' USING errcode = '42501';
  END IF;

  WITH per_user AS (
    SELECT
      f.user_id,
      count(*)::bigint AS file_count,
      coalesce(sum(f.size_bytes), 0)::bigint AS total_bytes
    FROM public.files AS f
    GROUP BY f.user_id
  )
  SELECT jsonb_build_object(
    'memberCount', (SELECT count(*)::bigint FROM public.profiles),
    'fileCount', coalesce((SELECT sum(p.file_count) FROM per_user AS p), 0),
    'trackedUploadBytes', coalesce((SELECT sum(p.total_bytes) FROM per_user AS p), 0),
    'perUser', coalesce(
      (SELECT jsonb_agg(
        jsonb_build_object(
          'user_id', p.user_id,
          'file_count', p.file_count,
          'total_bytes', p.total_bytes
        ) ORDER BY p.total_bytes DESC
      ) FROM per_user AS p),
      '[]'::jsonb
    )
  )
  INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_storage_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_storage_overview() TO authenticated;

NOTIFY pgrst, 'reload schema';
