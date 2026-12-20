-- 20261230_coach_home_client_stats.sql
-- Per-client numbers for the Coach Home and My Clients cards, counted in the
-- database. /api/coach/home used to download every application on the roster
-- (2,200 rows on a 127-client roster) plus their status history and the
-- coach's recommendations, then count in memory.
--
-- One row per input position (idx, 1-based), so a client who appears twice
-- (two acting coaches) gets two rows, each against its own baseline:
--   app_count        all applications
--   applications     not closed / not_interested (NULL status counts)
--   interviewing, offers, rejected   current status
--   applied_count    applied, interviewing, offer, rejected or withdrawn
--   last_activity    newest application created_at
--   new_apps         applications created after the baseline
--   status_changes   status-history rows after the baseline
--   pending_recs     practice recommendations still 'new'
--   rec_responses    practice recommendations answered after the baseline
-- The baseline is the coach's last view of this client, else the accepted
-- time, else the epoch: the route passes it in, exactly as it computed it.
--
-- Read by app/api/coach/home/route.ts. Apply BEFORE deploying that code: dev
-- before staging, prod before a promote. Safe to run twice.

CREATE OR REPLACE FUNCTION public.coach_home_client_stats(
  p_profile_ids  uuid[],
  p_baselines    timestamptz[],
  p_practice_ids uuid[]
)
RETURNS TABLE (
  idx             integer,
  app_count       integer,
  applications    integer,
  interviewing    integer,
  offers          integer,
  rejected        integer,
  applied_count   integer,
  last_activity   timestamptz,
  new_apps        integer,
  status_changes  integer,
  pending_recs    integer,
  rec_responses   integer
)
LANGUAGE sql
STABLE
SET search_path = public
AS $fn$
  SELECT
    r.idx::integer,
    ap.app_count::integer,
    ap.applications::integer,
    ap.interviewing::integer,
    ap.offers::integer,
    ap.rejected::integer,
    ap.applied_count::integer,
    ap.last_activity,
    ap.new_apps::integer,
    hc.status_changes::integer,
    rc.pending_recs::integer,
    rc.rec_responses::integer
  FROM unnest(p_profile_ids, p_baselines) WITH ORDINALITY AS r(profile_id, baseline, idx)
  CROSS JOIN LATERAL (
    SELECT
      count(*) AS app_count,
      count(*) FILTER (WHERE a.application_status IS DISTINCT FROM 'closed'
                         AND a.application_status IS DISTINCT FROM 'not_interested') AS applications,
      count(*) FILTER (WHERE a.application_status = 'interviewing') AS interviewing,
      count(*) FILTER (WHERE a.application_status = 'offer') AS offers,
      count(*) FILTER (WHERE a.application_status = 'rejected') AS rejected,
      count(*) FILTER (WHERE a.application_status IN ('applied', 'interviewing', 'offer', 'rejected', 'withdrawn')) AS applied_count,
      max(a.created_at) AS last_activity,
      count(*) FILTER (WHERE a.created_at > r.baseline) AS new_apps
    FROM public.signal_applications a
    WHERE a.profile_id = r.profile_id
  ) ap
  CROSS JOIN LATERAL (
    SELECT count(*) AS status_changes
    FROM public.signal_applications_status_history h
    JOIN public.signal_applications a ON a.id = h.application_id
    WHERE a.profile_id = r.profile_id
      AND h.changed_at > r.baseline
  ) hc
  CROSS JOIN LATERAL (
    SELECT
      count(*) FILTER (WHERE c.client_status = 'new') AS pending_recs,
      count(*) FILTER (WHERE c.client_responded_at > r.baseline) AS rec_responses
    FROM public.coach_job_recommendations c
    WHERE c.client_profile_id = r.profile_id
      AND c.coach_profile_id = ANY (p_practice_ids)
  ) rc
  ORDER BY r.idx
$fn$;

REVOKE ALL ON FUNCTION public.coach_home_client_stats(uuid[], timestamptz[], uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.coach_home_client_stats(uuid[], timestamptz[], uuid[]) TO service_role;
COMMENT ON FUNCTION public.coach_home_client_stats(uuid[], timestamptz[], uuid[]) IS
  'Coach Home / My Clients card numbers (20261230; app/api/coach/home/route.ts): per input position, application counts by status, last activity, and updates since that position''s baseline (new applications, status changes, recommendation responses), plus pending practice recommendations. Service role only.';

-- Verify:
-- SELECT proname, prosecdef FROM pg_proc WHERE proname = 'coach_home_client_stats';
--   -- one row, prosecdef false
