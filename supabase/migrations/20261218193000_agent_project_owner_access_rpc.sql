-- Consolidate project-owner and creator authorization into one PostgREST round trip.
-- The function returns only the owner ID and enforces access using the caller's JWT.
CREATE OR REPLACE FUNCTION public.get_agent_project_owner(p_project_id uuid)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_owner_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Sign in to access this project.' USING errcode = '42501';
  END IF;

  SELECT p.user_id
    INTO v_owner_id
    FROM public.agent_projects AS p
   WHERE p.id = p_project_id;

  IF v_owner_id IS NULL THEN
    RAISE EXCEPTION 'This project is not available in your account.' USING errcode = 'P0002';
  END IF;

  IF v_owner_id = v_user_id
     OR public.has_role(v_user_id, 'creator'::public.app_role) THEN
    RETURN v_owner_id;
  END IF;

  RAISE EXCEPTION 'This project is not available in your account.' USING errcode = '42501';
END;
$$;

REVOKE ALL ON FUNCTION public.get_agent_project_owner(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_agent_project_owner(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
