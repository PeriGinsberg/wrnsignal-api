-- 20261216_postings_apply_url_index.sql
--
-- Company Intel cleanup step 4 looks saved jobs up in postings by their link
-- (signal_applications.job_url = postings.apply_url). apply_url had no index,
-- so each lookup read the whole table. Additive: one index, no data change.
-- CONCURRENTLY so ingest keeps writing while it builds; run it on its own,
-- not inside a transaction. Safe to re-run.

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_postings_apply_url
  ON public.postings (apply_url) WHERE apply_url IS NOT NULL;
