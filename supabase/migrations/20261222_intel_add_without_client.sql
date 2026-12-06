-- 20261222_intel_add_without_client.sql
-- Intel "Add without a client": a coach adds a company or a job straight into
-- Intel, with no client attached (lib/intel/add.ts, /api/coach/intel/add).
--
-- ADDITIVE. Six new columns, nothing dropped or rewritten. Every existing row
-- gets source = 'signal' (it came from SIGNAL client data: the nightly sync,
-- the backfill or the cleanup); rows a coach adds in Intel get 'coach'.
-- Existing readers and the sync ignore the new columns.

-- ---------------------------------------------------------------------------
-- 1. Companies
-- ---------------------------------------------------------------------------
-- coach_metro: one of the 13 metros in lib/intel/regions.ts METROS, set by the
-- coach who added the company (checked in the app, not here, so the list can
-- change without a migration). The Metro filter matches a saved job's metro OR
-- this one.
ALTER TABLE public.intel_companies
  ADD COLUMN IF NOT EXISTS coach_metro text,
  ADD COLUMN IF NOT EXISTS source      text NOT NULL DEFAULT 'signal' CHECK (source IN ('signal','coach')),
  ADD COLUMN IF NOT EXISTS added_by    uuid REFERENCES public.client_profiles(id) ON DELETE SET NULL;

-- ---------------------------------------------------------------------------
-- 2. Saved jobs (evidence)
-- ---------------------------------------------------------------------------
-- url: the posting link for a job a coach added. Client saves keep reading the
-- link from signal_applications.job_url, as today.
-- source 'coach' rows have no client and no saved job behind them; they show
-- "Added by coach", never "Former client" (which stays the label for a save
-- whose client was deleted).
ALTER TABLE public.intel_job_evidence
  ADD COLUMN IF NOT EXISTS url      text,
  ADD COLUMN IF NOT EXISTS source   text NOT NULL DEFAULT 'signal' CHECK (source IN ('signal','coach')),
  ADD COLUMN IF NOT EXISTS added_by uuid REFERENCES public.client_profiles(id) ON DELETE SET NULL;

NOTIFY pgrst, 'reload schema';

-- Rollback (only while no coach-added rows need keeping):
--   DELETE FROM public.intel_job_evidence WHERE source = 'coach';
--   ALTER TABLE public.intel_job_evidence DROP COLUMN IF EXISTS url, DROP COLUMN IF EXISTS source, DROP COLUMN IF EXISTS added_by;
--   ALTER TABLE public.intel_companies DROP COLUMN IF EXISTS coach_metro, DROP COLUMN IF EXISTS source, DROP COLUMN IF EXISTS added_by;
--   NOTIFY pgrst, 'reload schema';
-- Coach-added companies would then stay as ordinary companies; delete them
-- first if they should go too.
