-- 20261231_networking_only_status.sql
--
-- Job Tracker status "Networking only, not applying" (networking_only): the
-- client likes the job but is not applying and wants to network into the
-- company. It stays on the active tracker and is not an application.
--
-- 1. The status CHECK accepts networking_only.
-- 2. coach_home_client_stats: `applications` leaves these jobs out
--    (`applied_count` already did, it lists the applied statuses).
-- 3. coach_home_metric_tiles: `total_applications` leaves them out.
-- The two functions are otherwise exactly 20261230's, and CREATE OR REPLACE
-- keeps their grants. No new columns: "not applied" is read from the live
-- status, so moving the job to Applied clears it.
--
-- Apply BEFORE deploying the code: dev before staging, prod before a promote.
-- Safe to run twice.
--
-- Rollback (only if no row holds networking_only): re-run the CHECK in
-- 20261223_tracker_hidden_statuses.sql and both 20261230_coach_home_* files.

BEGIN;

ALTER TABLE public.signal_applications
  DROP CONSTRAINT IF EXISTS signal_applications_application_status_check;
ALTER TABLE public.signal_applications
  ADD CONSTRAINT signal_applications_application_status_check
  CHECK (application_status IN ('saved', 'applied', 'interviewing', 'offer', 'rejected', 'withdrawn', 'closed', 'not_interested', 'networking_only'));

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
                         AND a.application_status IS DISTINCT FROM 'not_interested'
                         AND a.application_status IS DISTINCT FROM 'networking_only') AS applications,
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
        AND a.application_status IS DISTINCT FROM 'networking_only'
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

COMMIT;

-- Verify:
-- SELECT pg_get_constraintdef(oid) LIKE '%networking_only%' FROM pg_constraint
--   WHERE conname = 'signal_applications_application_status_check';            -- true
-- SELECT proname, prosrc LIKE '%networking_only%' FROM pg_proc
--   WHERE proname IN ('coach_home_client_stats', 'coach_home_metric_tiles');   -- 2 rows, true
