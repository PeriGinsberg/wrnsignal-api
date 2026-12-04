-- 20261211_intel_job_evidence_location.sql
--
-- Where a saved job was, kept on its evidence row so the company page can show
-- locations after a client deletes the job (evidence is permanent; the saved
-- job is not). The nightly sync (lib/intel/sync.ts) fills it on new evidence;
-- the UPDATE below fills the rows that already exist. Safe to re-run.

ALTER TABLE public.intel_job_evidence ADD COLUMN IF NOT EXISTS location text;

UPDATE public.intel_job_evidence e
SET location = NULLIF(btrim(a.location), '')
FROM public.signal_applications a
WHERE a.id = e.signal_application_id
  AND e.location IS NULL
  AND NULLIF(btrim(a.location), '') IS NOT NULL;
