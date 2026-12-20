-- 20261230_coach_home_last_sign_in.sql
-- Last sign-in time for a given set of auth users. The needs-attention rule R1
-- ("hasn't logged in for 7+ days", app/api/_lib/coachEngagementHeuristics.ts)
-- used to page through EVERY account in the auth system on each Coach Home
-- load, because the admin API has no fetch-by-ids; that cost grows with every
-- new account. This reads only the coach's own clients.
--
-- SECURITY DEFINER because auth.users is not readable by the API roles. That
-- makes the grants the safety: service_role only, never anon or authenticated,
-- and it returns nothing but the id and the sign-in time.
--
-- Read by app/api/_lib/coachEngagementHeuristics.ts. Apply BEFORE deploying
-- that code: dev before staging, prod before a promote. Safe to run twice.

CREATE OR REPLACE FUNCTION public.coach_home_last_sign_in(p_user_ids uuid[])
RETURNS TABLE (user_id uuid, last_sign_in_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT u.id, u.last_sign_in_at
  FROM auth.users u
  WHERE u.id = ANY (p_user_ids)
$fn$;

REVOKE ALL ON FUNCTION public.coach_home_last_sign_in(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.coach_home_last_sign_in(uuid[]) TO service_role;
COMMENT ON FUNCTION public.coach_home_last_sign_in(uuid[]) IS
  'Needs-attention R1 (20261230; app/api/_lib/coachEngagementHeuristics.ts): last_sign_in_at for the given auth user ids only. SECURITY DEFINER over auth.users; service role only.';

-- Verify (expect prosecdef true, and only postgres/service_role with EXECUTE):
-- SELECT proname, prosecdef FROM pg_proc WHERE proname = 'coach_home_last_sign_in';
-- SELECT grantee, privilege_type FROM information_schema.routine_privileges
--   WHERE routine_name = 'coach_home_last_sign_in';
