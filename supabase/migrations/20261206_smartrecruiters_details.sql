-- 20261206_smartrecruiters_details.sql
-- SmartRecruiters descriptions (Peri, 2026-11-29).
--
-- SmartRecruiters' postings list carries no job text, so description_md5 stayed
-- NULL: never enriched, never scored, never released. lib/ingest/srDetails.ts
-- now fetches each live, rule-passing, undecided posting's detail and stores the
-- text in raw.description, which description_md5 is generated from.
--
-- postings.detail_fetched_at   when the detail was fetched (NULL: not yet).
--                              Set on a 404 too, with no text: the posting is
--                              gone and is not asked for again.
--
-- postings_touch_last_seen()   20261109's body plus two rules:
--   1. The nightly sweep re-finds a posting with the list item as raw, which
--      has no description. For smartrecruiters rows the stored description is
--      kept; without this every sweep would wipe it, the posting would fall
--      back to unscored and be re-judged the next night.
--   2. A detail write (detail_fetched_at changed) is a read of the posting, not
--      a sighting on the board: last_seen_at stays, as for enrichment writes.
-- description_md5 is a generated column, computed after BEFORE triggers, so it
-- follows the kept description.
--
-- Run before deploying the code that writes detail_fetched_at.
-- Same file for dev and prod. Safe to run again. One transaction.

BEGIN;

ALTER TABLE public.postings
  ADD COLUMN IF NOT EXISTS detail_fetched_at timestamptz;
COMMENT ON COLUMN public.postings.detail_fetched_at IS
  'SmartRecruiters: when the posting detail was fetched for its description (lib/ingest/srDetails.ts). Set on a 404 too. NULL: not fetched.';

CREATE OR REPLACE FUNCTION public.postings_touch_last_seen()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.source IN ('serpapi', 'searchapi')
     AND OLD.source IS DISTINCT FROM 'serpapi'
     AND OLD.source IS DISTINCT FROM 'searchapi' THEN
    NEW := OLD;
    NEW.last_seen_elsewhere_at = now();
    NEW.updated_at = now();
    RETURN NEW;
  END IF;

  NEW.first_seen_at = OLD.first_seen_at;

  -- A re-find from the list carries no description: keep the one the detail fetch stored.
  IF NEW.source = 'smartrecruiters' AND OLD.source = 'smartrecruiters'
     AND NOT (coalesce(NEW.raw, '{}'::jsonb) ? 'description')
     AND coalesce(OLD.raw, '{}'::jsonb) ? 'description' THEN
    NEW.raw = coalesce(NEW.raw, '{}'::jsonb) || jsonb_build_object('description', OLD.raw -> 'description');
  END IF;

  -- A re-read of data already stored (enrichment, re-choosing the apply link,
  -- checking it, or fetching the detail) is not a new sighting on the board.
  IF NEW.enriched_at IS NOT DISTINCT FROM OLD.enriched_at
     AND NEW.enrichment_failed_at IS NOT DISTINCT FROM OLD.enrichment_failed_at
     AND NEW.enrichment_description_md5 IS NOT DISTINCT FROM OLD.enrichment_description_md5
     AND NEW.apply_link_checked_at IS NOT DISTINCT FROM OLD.apply_link_checked_at
     AND NEW.link_checked_at IS NOT DISTINCT FROM OLD.link_checked_at
     AND NEW.detail_fetched_at IS NOT DISTINCT FROM OLD.detail_fetched_at THEN
    NEW.last_seen_at = now();
  ELSE
    NEW.last_seen_at = OLD.last_seen_at;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
COMMENT ON FUNCTION public.postings_touch_last_seen() IS
  'BEFORE UPDATE on postings: an aggregator (serpapi/searchapi) upsert onto a direct source''s row changes nothing but last_seen_elsewhere_at and updated_at. Otherwise pins first_seen_at; keeps a SmartRecruiters description the list re-find lacks (20261206); and advances last_seen_at only on an ingest write: an enrichment write, an apply-link re-choice, a link check or a detail fetch (enriched_at, enrichment_failed_at, enrichment_description_md5, apply_link_checked_at, link_checked_at or detail_fetched_at changed) leaves it alone.';

NOTIFY pgrst, 'reload schema';

COMMIT;

-- Verify (one row, every column true):
-- SELECT
--   EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'postings' AND column_name = 'detail_fetched_at') AS column_added,
--   pg_get_functiondef('public.postings_touch_last_seen()'::regprocedure) LIKE '%detail_fetched_at%' AS trigger_pins_detail_fetch,
--   pg_get_functiondef('public.postings_touch_last_seen()'::regprocedure) LIKE '%smartrecruiters%' AS trigger_keeps_description;
