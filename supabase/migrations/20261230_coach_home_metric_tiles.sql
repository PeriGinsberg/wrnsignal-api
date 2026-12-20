-- 20261230_coach_home_metric_tiles.sql
-- Coach Home metric tiles (Total Applications, Interviewing, Offers) counted in
-- the database. /api/coach/home used to read every status-history row for every
-- application on the roster, twice over (about 44 calls on a 127-client roster),
-- to produce three numbers.
--
-- Same rules as the route had (app/api/coach/home/route.ts, section 5):
--   total_applications  applications of the A+I clients created since p_since
--   total_interviewing  A+I applications with a history row to 'interviewing'
--                       since p_since, OR with no history row at all, current
--                       status 'interviewing' and created since p_since
--   total_offers        the same for 'offer', over the A+I+Archived clients
-- p_since NULL means all time. The profile arrays may repeat an id (a client on
-- two acting coaches' rosters); like the route, each repeat counts its
-- applications again for the two transition tiles, but not for
-- total_applications, which was an IN filter.
--
-- Read by app/api/coach/home/route.ts. Apply BEFORE deploying that code: dev
-- before staging, prod before a promote. Safe to run twice.

CREATE OR REPLACE FUNCTION public.coach_home_metric_tiles(
  p_ai_profile_ids  uuid[],
  p_aia_profile_ids uuid[],
  p_since           timestamptz
)
RETURNS TABLE (total_applications integer, total_interviewing integer, total_offers integer)
LANGUAGE sql
STABLE
SET search_path = public
AS $fn$
  WITH ai_apps AS (
    SELECT a.id, a.application_status, a.created_at
    FROM unnest(p_ai_profile_ids) AS s(profile_id)
    JOIN public.signal_applications a ON a.profile_id = s.profile_id
  ),
  aia_apps AS (
    SELECT a.id, a.application_status, a.created_at
    FROM unnest(p_aia_profile_ids) AS s(profile_id)
    JOIN public.signal_applications a ON a.profile_id = s.profile_id
  )
  SELECT
    (SELECT count(*)
       FROM public.signal_applications a
      WHERE a.profile_id = ANY (p_ai_profile_ids)
        AND (p_since IS NULL OR a.created_at >= p_since))::integer,
    (SELECT count(*)
       FROM ai_apps x
      WHERE EXISTS (SELECT 1 FROM public.signal_applications_status_history h
                     WHERE h.application_id = x.id AND h.to_status = 'interviewing'
                       AND (p_since IS NULL OR h.changed_at >= p_since))
         OR (NOT EXISTS (SELECT 1 FROM public.signal_applications_status_history h
                          WHERE h.application_id = x.id)
             AND x.application_status = 'interviewing'
             AND (p_since IS NULL OR x.created_at >= p_since)))::integer,
    (SELECT count(*)
       FROM aia_apps x
      WHERE EXISTS (SELECT 1 FROM public.signal_applications_status_history h
                     WHERE h.application_id = x.id AND h.to_status = 'offer'
                       AND (p_since IS NULL OR h.changed_at >= p_since))
         OR (NOT EXISTS (SELECT 1 FROM public.signal_applications_status_history h
                          WHERE h.application_id = x.id)
             AND x.application_status = 'offer'
             AND (p_since IS NULL OR x.created_at >= p_since)))::integer
$fn$;

REVOKE ALL ON FUNCTION public.coach_home_metric_tiles(uuid[], uuid[], timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.coach_home_metric_tiles(uuid[], uuid[], timestamptz) TO service_role;
COMMENT ON FUNCTION public.coach_home_metric_tiles(uuid[], uuid[], timestamptz) IS
  'Coach Home metric tiles (20261230; app/api/coach/home/route.ts): total applications, interviewing and offers for the given A+I / A+I+Archived client profiles since p_since (NULL = all time), with the no-history fallback. Service role only.';

-- Verify:
-- SELECT proname, prosecdef FROM pg_proc WHERE proname = 'coach_home_metric_tiles';
--   -- one row, prosecdef false
