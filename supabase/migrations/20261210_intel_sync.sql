-- 20261210_intel_sync.sql
-- The nightly intel sync (lib/intel/sync.ts, /api/internal/intel/sync).
-- Plan approved 2026-12-03; decisions in docs/intel-database-decisions.md.
--
-- ADDITIVE. Two new tables, two new nullable columns, three widened CHECKs.
-- Nothing existing changes meaning.

-- ---------------------------------------------------------------------------
-- 1. Run log
-- ---------------------------------------------------------------------------
-- One row per run, healthy or not. created_at is what the artifact-write
-- monitor watches: no row in 24h means the sync did not run at all.
-- 'running' rows double as the overlap guard: a run that finds one younger
-- than 15 minutes skips; an older one is a crashed run and is marked failed.
CREATE TABLE IF NOT EXISTS public.intel_sync_runs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trigger      text NOT NULL CHECK (trigger IN ('cron','manual','script')),
  status       text NOT NULL DEFAULT 'running' CHECK (status IN ('running','ok','failed','skipped')),
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz,
  counts       jsonb,     -- what the run added, linked, moved or copied
  totals       jsonb,     -- table sizes after the run; a later drop is an alarm
  warnings     jsonb,     -- things it saw and deliberately left alone
  error        text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_intel_sync_runs_started ON public.intel_sync_runs (started_at DESC);

-- ---------------------------------------------------------------------------
-- 2. Evidence: a permanent snapshot of every linked saved job
-- ---------------------------------------------------------------------------
-- Decided 2026-12-03: "Jobs we have proof of" must survive a client deleting a
-- saved job. The snapshot keeps title, company name as saved, and when it was
-- saved; the link to the application goes NULL if the application goes.
-- A plain UNIQUE (not a partial index) so the sync can upsert on it; NULLs are
-- distinct, so evidence whose application was deleted all stays.
CREATE TABLE IF NOT EXISTS public.intel_job_evidence (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id            uuid NOT NULL REFERENCES public.intel_companies(id) ON DELETE CASCADE,
  signal_application_id uuid REFERENCES public.signal_applications(id) ON DELETE SET NULL,
  client_profile_id     uuid REFERENCES public.client_profiles(id) ON DELETE SET NULL,
  job_title             text,
  company_name          text,
  saved_at              timestamptz NOT NULL,
  captured_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT intel_job_evidence_application_unique UNIQUE (signal_application_id)
);
CREATE INDEX IF NOT EXISTS idx_intel_job_evidence_company ON public.intel_job_evidence (company_id, saved_at DESC);

-- ---------------------------------------------------------------------------
-- 3. Edits made in the intel area win
-- ---------------------------------------------------------------------------
-- Set by the intel screens (not built yet) when Peri edits a record. The sync
-- never copies a board edit over a record that has one.
ALTER TABLE public.intel_companies ADD COLUMN IF NOT EXISTS intel_edited_at timestamptz;
ALTER TABLE public.intel_contacts  ADD COLUMN IF NOT EXISTS intel_edited_at timestamptz;

-- ---------------------------------------------------------------------------
-- 4. 'sync' as a source
-- ---------------------------------------------------------------------------
-- Rows the nightly sync creates say so; the first backfill's rows keep 'backfill'.
ALTER TABLE public.intel_company_aliases DROP CONSTRAINT IF EXISTS intel_company_aliases_source_check;
ALTER TABLE public.intel_company_aliases ADD CONSTRAINT intel_company_aliases_source_check
  CHECK (source IN ('backfill','employer_aliases','link','manual','sync'));
ALTER TABLE public.intel_contacts DROP CONSTRAINT IF EXISTS intel_contacts_source_check;
ALTER TABLE public.intel_contacts ADD CONSTRAINT intel_contacts_source_check
  CHECK (source IN ('backfill','coach','workbook_import','sync'));
ALTER TABLE public.intel_contact_gives DROP CONSTRAINT IF EXISTS intel_contact_gives_source_check;
ALTER TABLE public.intel_contact_gives ADD CONSTRAINT intel_contact_gives_source_check
  CHECK (source IN ('send','backfill','sync'));

ALTER TABLE public.intel_sync_runs    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intel_job_evidence ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
