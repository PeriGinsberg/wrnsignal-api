-- 20261212_intel_job_evidence_location_fallbacks.sql
--
-- Fills EMPTY intel_job_evidence.location with the first real place, by the
-- rule in lib/intel/location.ts (the nightly sync uses the same rule):
--
--   1. signal_applications.location
--   2. the JobFit city, job_signals.location.city: the run jobfit_run_id
--      names first, then the newest run whose application_id is the job
--   3. the job queue posting's location (posting_matches, oldest match first);
--      "2 Locations" is skipped, "Anywhere" becomes Remote
--   4. 'Remote', when the first of those runs with a known work mode says remote
--
-- A location already set is never changed. Safe to re-run. Needs 20261211.
-- Before and after: tests/intel/locations-dry-run.ts (--check after).

WITH ev AS (
  SELECT e.id, a.id AS app_id, a.jobfit_run_id,
         a.location AS saved
  FROM public.intel_job_evidence e
  JOIN public.signal_applications a ON a.id = e.signal_application_id
  WHERE NULLIF(btrim(e.location), '') IS NULL
),
runs AS (
  -- every run linked to the job, either way, once each
  SELECT ev.id AS ev_id, r.id AS run_id, r.created_at,
         (r.id = ev.jobfit_run_id) AS named,
         btrim(r.result_json->'job_signals'->'location'->>'city') AS city,
         lower(btrim(r.result_json->'job_signals'->'location'->>'mode')) AS mode
  FROM ev
  JOIN public.jobfit_runs r ON r.id = ev.jobfit_run_id
  UNION ALL
  SELECT ev.id, r.id, r.created_at, false,
         btrim(r.result_json->'job_signals'->'location'->>'city'),
         lower(btrim(r.result_json->'job_signals'->'location'->>'mode'))
  FROM ev
  JOIN public.jobfit_runs r ON r.application_id = ev.app_id
  WHERE r.id IS DISTINCT FROM ev.jobfit_run_id
),
pick AS (
  SELECT ev.id,
    COALESCE(
      CASE WHEN lower(btrim(ev.saved)) IN ('', 'unclear', 'null', 'undefined', 'n/a', 'none') THEN NULL ELSE btrim(ev.saved) END,
      (SELECT ru.city FROM runs ru
        WHERE ru.ev_id = ev.id AND lower(coalesce(ru.city, '')) NOT IN ('', 'unclear', 'null', 'undefined', 'n/a', 'none')
        ORDER BY ru.named DESC, ru.created_at DESC LIMIT 1),
      (SELECT CASE WHEN btrim(p.location) ~* '^anywhere\M' THEN 'Remote' ELSE btrim(p.location) END
        FROM public.posting_matches m JOIN public.postings p ON p.id = m.posting_id
        WHERE m.signal_application_id = ev.app_id
          AND lower(btrim(coalesce(p.location, ''))) NOT IN ('', 'unclear', 'null', 'undefined', 'n/a', 'none')
          AND btrim(p.location) !~* '^[0-9]+\s+locations?$'
        ORDER BY m.created_at, m.id LIMIT 1),
      (SELECT CASE WHEN ru.mode = 'remote' THEN 'Remote' END FROM runs ru
        WHERE ru.ev_id = ev.id AND coalesce(ru.mode, '') NOT IN ('', 'unclear', 'null', 'undefined', 'n/a', 'none')
        ORDER BY ru.named DESC, ru.created_at DESC LIMIT 1)
    ) AS location
  FROM ev
)
UPDATE public.intel_job_evidence e
SET location = pick.location
FROM pick
WHERE e.id = pick.id
  AND pick.location IS NOT NULL
  AND NULLIF(btrim(e.location), '') IS NULL;
