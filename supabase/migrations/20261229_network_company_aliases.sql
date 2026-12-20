-- 20261229_network_company_aliases.sql
-- Other names a company goes by on one client's board. When an import's
-- workbook names a company that only looks like one on the board ("UNC School
-- of Law" vs "University of North Carolina at Chapel Hill - School of Law"),
-- the coach matches it once in the preview and the workbook's name is kept
-- here, so the next import matches it without asking.
--
-- Read by lib/network-tracker/import-load.ts (loadBoardState). The import
-- SELECTs this column, so this must be applied BEFORE the code that reads it
-- is deployed, on dev before staging and on prod before a promote.
--
-- Additive; safe to run twice.

ALTER TABLE public.network_companies
  ADD COLUMN IF NOT EXISTS aliases text[] NOT NULL DEFAULT '{}'::text[];

-- Verify:
-- SELECT column_name, data_type, column_default, is_nullable FROM information_schema.columns
--   WHERE table_schema = 'public' AND table_name = 'network_companies' AND column_name = 'aliases';
--   -- aliases | ARRAY | '{}'::text[] | NO
