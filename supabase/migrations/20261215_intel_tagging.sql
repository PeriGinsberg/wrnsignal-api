-- 20261215_intel_tagging.sql
--
-- Company Intel Step 2: Claude tagging (docs/intel-tagging-plan.md).
-- Adds empty columns only. No UPDATE, no default, no change to any existing
-- column or row: every new column starts NULL on all existing rows, and the
-- backfill (Batch API) fills them later. Safe to re-run.
--
-- Saved jobs (intel_job_evidence):
--   role_tag   one of the tags in lib/intel/roles.ts or 'No role tag'; checked
--              in code, not here, so a list change needs no migration
--   ai_cities  every stated job location, in the order named; '{}' when the
--              posting states none. NULL means not tagged yet.
--   work_mode  remote / hybrid / onsite / not stated
--   tagged_by  the model id that tagged the row
--   tagged_at  when it was tagged
--
-- Companies (intel_companies.industry_tags already exists, empty on every row):
--   industry_source      'claude' or 'edited' (an edit on the company page wins)
--   industry_tagged_at   when the industry tags were last set

ALTER TABLE public.intel_job_evidence
  ADD COLUMN IF NOT EXISTS role_tag  text,
  ADD COLUMN IF NOT EXISTS ai_cities text[],
  ADD COLUMN IF NOT EXISTS work_mode text
    CHECK (work_mode IN ('remote', 'hybrid', 'onsite', 'not stated')),
  ADD COLUMN IF NOT EXISTS tagged_by text,
  ADD COLUMN IF NOT EXISTS tagged_at timestamptz;

ALTER TABLE public.intel_companies
  ADD COLUMN IF NOT EXISTS industry_source text
    CHECK (industry_source IN ('claude', 'edited')),
  ADD COLUMN IF NOT EXISTS industry_tagged_at timestamptz;
