-- 20261217_intel_job_evidence_title_only.sql
--
-- Company Intel cleanup step 5: mark saved jobs tagged from the job title
-- alone (no job description anywhere), so the company page can label them
-- "Title only".
--   true   tagged from the title only
--   false  tagged from a description (JobFit's, or the job board's)
--   NULL   not set yet: rows tagged before this column, until the step 5
--          backfill (tests/intel/fill-board-jobs.ts --write-title-only) runs
-- The nightly tagger sets it on each job it tags. Additive: one nullable
-- column, no default, no change to any existing row. Safe to re-run.
-- Apply BEFORE deploying the code that reads and writes it.

ALTER TABLE public.intel_job_evidence ADD COLUMN IF NOT EXISTS title_only boolean;

NOTIFY pgrst, 'reload schema';
