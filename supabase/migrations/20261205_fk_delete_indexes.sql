-- Indexes on two foreign keys that point at signal_applications, so deleting a
-- tracker job does not read either table end to end.
--
-- Found 2026-11-17 resetting a client's tracker in prod: EXPLAIN ANALYZE of a
-- 4-row signal_applications delete spent 35.4s in the posting_matches FK check
-- and 1.1s in the jobfit_runs one (37s total), past PostgREST's statement
-- timeout, so the tracker's Delete was timing out. Already applied to prod by
-- hand (CONCURRENTLY, 2026-11-17); IF NOT EXISTS makes this a no-op there.
--
-- CONCURRENTLY cannot run inside a transaction. If the migration runner wraps
-- this file in one, run each statement on its own in the SQL Editor instead.

CREATE INDEX CONCURRENTLY IF NOT EXISTS posting_matches_signal_application_idx
  ON public.posting_matches (signal_application_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS jobfit_runs_application_id_idx
  ON public.jobfit_runs (application_id);
