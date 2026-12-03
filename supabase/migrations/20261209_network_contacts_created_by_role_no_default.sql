-- 20261209_network_contacts_created_by_role_no_default.sql
-- Decisions: docs/intel-database-decisions.md (approved 2026-12-03)
--
-- Client-added contacts never go into intel_contacts; only coach-added ones
-- are shared. That rule reads network_contacts.created_by_role, so the column
-- must say who actually added the row.
--
-- 20260903_network_attribution.sql gave it DEFAULT 'client'. With a default,
-- a writer that forgets the field records the client as the author and the
-- row is silently kept out of the shared database (or, worse, a coach row is
-- mislabelled). Dropping the default makes that writer fail on NOT NULL
-- instead.
--
-- Every writer already sets it, so nothing in the app changes:
--   app/api/network/contacts/route.ts       ...createdBy(scope)
--   app/api/network/import/commit/route.ts  ...attribution (createdBy(scope))
-- The test and seed scripts that insert contacts directly set it explicitly
-- in the same commit.
--
-- Existing rows keep their value. Rows from before 2026-09-03 all read
-- 'client' (the old default), coach imports included, which is why the intel
-- backfill takes every existing row rather than trusting this column for them.
--
-- network_companies.created_by_role keeps its default: companies are not
-- shared by this rule.

ALTER TABLE public.network_contacts ALTER COLUMN created_by_role DROP DEFAULT;

NOTIFY pgrst, 'reload schema';
