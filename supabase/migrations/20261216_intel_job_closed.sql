-- 20261216_intel_job_closed.sql
--
-- Intel Jobs view: a coach can mark a job's posting Closed. A job row is a
-- group of saved jobs (lib/intel/jobs.ts), so the mark is kept per saved job
-- (intel_job_evidence): marking a row Closed adds every save in it, marking it
-- Open again removes them. A row with any closed save reads Closed. No row
-- here means Open. New table only; nothing existing changes. Safe to re-run.

CREATE TABLE IF NOT EXISTS public.intel_job_closed (
  evidence_id uuid PRIMARY KEY REFERENCES public.intel_job_evidence(id) ON DELETE CASCADE,
  closed_by   uuid,
  closed_at   timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.intel_job_closed ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
