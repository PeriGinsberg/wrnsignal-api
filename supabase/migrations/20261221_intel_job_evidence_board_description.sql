-- 20261221_intel_job_evidence_board_description.sql
--
-- Company Intel cleanup step 5: the job description read back from the job's
-- board (Greenhouse, Lever, Ashby, SmartRecruiters, Workday) for saved jobs
-- JobFit has no description for. The tagger (lib/intel/tagging.ts) uses it
-- when there is no JobFit description, so a job re-tagged by the nightly sync
-- is tagged from the full posting. Filled by tests/intel/fill-board-jobs.ts
-- --write-board-descriptions. Additive: one nullable column. Safe to re-run.
-- Apply BEFORE deploying the code that reads it (the nightly tagger selects it).

ALTER TABLE public.intel_job_evidence ADD COLUMN IF NOT EXISTS board_description text;

NOTIFY pgrst, 'reload schema';
