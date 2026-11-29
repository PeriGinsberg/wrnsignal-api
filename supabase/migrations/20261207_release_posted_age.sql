-- 20261207_release_posted_age.sql
-- Job Queue release: only postings posted within the last p_max_posted_days
-- (Peri, 2026-11-29). PIPELINE_QUEUE_MAX_POSTED_DAYS, default 14
-- (lib/pipeline/queueRelease.ts).
--
-- A posting with no posted date (posted_at NULL) is held, not released: no
-- fallback to first_seen_at. For Google Jobs a NULL date usually means older
-- than a month ("1 month ago" is too coarse to store); Workday never has one.
-- A match with a stated application deadline today or later, however far out,
-- is exempt (every deadline-urgent match is one of these). The exemption only
-- lifts the age limit: the match must still pass the floor or be urgent.
--
-- A held match stays a candidate and expires as any unreleased one does, after
-- p_expire_nights release nights. Expiry and the below-floor count are
-- unchanged. The result gains held_by_age: per client, the candidates held
-- back by the limit tonight (they would otherwise have competed for release).
--
-- release_queue() is 20261202's body with the candidates split into base
-- (unchanged conditions) and cand (base, recent or open deadline), the held count,
-- and a sixth parameter, p_max_posted_days DEFAULT 14 (NULL: no age limit). The 5-argument
-- version is dropped: with both present a 5-argument call would be ambiguous.
-- The deployed code's 5-argument call keeps working and gets the default, so
-- this runs BEFORE the code that passes the sixth. statement_timeout 60s is
-- repeated from 20261204 (it lives on the function, and this is a new one).
--
-- Same file for dev and prod. Safe to run again. One transaction.

BEGIN;

DROP FUNCTION IF EXISTS public.release_queue(integer, integer, integer, integer, timestamptz);

CREATE OR REPLACE FUNCTION public.release_queue(
  p_floor integer,
  p_limit integer,
  p_expire_nights integer,
  p_deadline_min integer,
  p_since timestamptz,
  p_max_posted_days integer DEFAULT 14
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE
SET search_path = public
SET statement_timeout = '60s'
AS $fn$
DECLARE
  v_today date := (now() AT TIME ZONE 'UTC')::date;
  v_first_night date;  -- the first release night ever
  v_nth date;          -- the Nth most recent release night, tonight included
  v_before date;       -- the (N+1)th: arrivals on or before it are past their window
  v_from timestamptz;  -- candidates arrived at or after this
  v_exp_from timestamptz;
  v_rel jsonb;
  v_exp jsonb;
  v_below jsonb;
  v_held jsonb;
BEGIN
  -- Tonight counts as a chance. Rolled back with everything else if anything below fails.
  INSERT INTO queue_release_nights (night) VALUES (v_today) ON CONFLICT (night) DO NOTHING;

  SELECT min(night) INTO v_first_night FROM queue_release_nights;
  SELECT night INTO v_nth FROM queue_release_nights WHERE night <= v_today ORDER BY night DESC OFFSET p_expire_nights - 1 LIMIT 1;
  SELECT night INTO v_before FROM queue_release_nights WHERE night <= v_today ORDER BY night DESC OFFSET p_expire_nights LIMIT 1;
  -- Fewer than N+1 release nights: everything since the first is still in its
  -- window, and so is a pre-go-live match (up to 30 days before it).
  v_from := (coalesce(v_before + 1, v_first_night - 30))::timestamp AT TIME ZONE 'UTC';
  v_exp_from := (CASE WHEN v_today < v_first_night + 30 THEN v_first_night - 30 ELSE v_today - 30 END)::timestamp AT TIME ZONE 'UTC';

  -- 1. Release: per client, deadline-urgent first, then queue rank, up to the
  --    limit less what was already released tonight (a second run the same
  --    night stays under the limit).
  --    Posted within the limit, or with a stated deadline today or later (any
  --    distance out, so every urgent match too): those are exempt. A NULL
  --    posted_at is not within it, so is held unless exempt (20261207).
  WITH base AS (
    SELECT q.match_id, q.client_profile_id,
      -- coalesce: no deadline must be false, not NULL (NULLs sort first in DESC).
      coalesce(q.score >= p_deadline_min AND q.application_deadline BETWEEN v_today AND v_today + 7, false) AS urgent,
      (p_max_posted_days IS NULL OR coalesce(q.posted_at >= now() - make_interval(days => p_max_posted_days), false)) AS recent,
      coalesce(q.application_deadline >= v_today, false) AS open_deadline,
      q.likely_closed, q.bad_link, q.tier, q.score, q.preferred_market, q.republished_only, q.first_queued_at
    FROM client_match_candidates q
    WHERE q.action IS NULL AND q.released_at IS NULL AND q.queue_expired_at IS NULL
      AND q.first_queued_at >= v_from
      AND (q.score >= p_floor OR (q.score >= p_deadline_min AND q.application_deadline BETWEEN v_today AND v_today + 7))
  ), cand AS (
    SELECT * FROM base WHERE recent OR open_deadline
  ), held AS (
    -- Would have been a candidate tonight but for the age limit.
    SELECT client_profile_id, count(*) AS n FROM base WHERE NOT recent AND NOT open_deadline GROUP BY 1
  ), ranked AS (
    SELECT c.*, row_number() OVER (
      PARTITION BY c.client_profile_id
      ORDER BY c.urgent DESC, c.likely_closed, c.bad_link, c.tier, c.score DESC, c.preferred_market DESC, c.republished_only, c.first_queued_at DESC
    ) AS rn
    FROM cand c
  ), already AS (
    SELECT client_profile_id, count(*) AS n FROM posting_matches WHERE released_night = v_today GROUP BY client_profile_id
  ), rel AS (
    UPDATE posting_matches m SET released_at = now(), released_night = v_today
    FROM ranked r LEFT JOIN already a ON a.client_profile_id = r.client_profile_id
    WHERE m.id = r.match_id AND r.rn <= p_limit - coalesce(a.n, 0)
    RETURNING m.client_profile_id, r.urgent
  )
  SELECT
    (SELECT coalesce(jsonb_object_agg(client_profile_id, jsonb_build_object('released', n, 'deadline', d)), '{}'::jsonb)
     FROM (SELECT client_profile_id, count(*) AS n, count(*) FILTER (WHERE urgent) AS d FROM rel GROUP BY 1) x),
    (SELECT coalesce(jsonb_object_agg(client_profile_id, n), '{}'::jsonb) FROM held)
  INTO v_rel, v_held;

  -- 2. Expire: entered (floor, or deadline-eligible since its first chance),
  --    still unreleased, and tonight was its Nth chance or later. A separate
  --    statement, so it sees step 1 (data-modifying CTEs in one statement share a snapshot).
  IF v_nth IS NULL THEN
    v_exp := '{}'::jsonb;
  ELSE
    WITH exp AS (
      UPDATE posting_matches m SET queue_expired_at = now()
      FROM client_match_candidates q
      WHERE m.id = q.match_id AND q.action IS NULL AND q.released_at IS NULL AND q.queue_expired_at IS NULL
        AND q.first_queued_at < ((v_nth + 1)::timestamp AT TIME ZONE 'UTC')
        AND q.first_queued_at >= v_exp_from
        AND (q.score >= p_floor OR (q.score >= p_deadline_min AND q.application_deadline
              BETWEEN greatest((q.first_queued_at AT TIME ZONE 'UTC')::date, v_first_night) AND v_today + 7))
      RETURNING m.client_profile_id
    )
    SELECT coalesce(jsonb_object_agg(client_profile_id, n), '{}'::jsonb) INTO v_exp
    FROM (SELECT client_profile_id, count(*) AS n FROM exp GROUP BY 1) x;
  END IF;

  -- 3. Below the floor: matches that arrived since the last release and did not enter.
  SELECT coalesce(jsonb_object_agg(client_profile_id, n), '{}'::jsonb) INTO v_below
  FROM (
    SELECT m.client_profile_id, count(*) AS n FROM posting_matches m
    WHERE m.released_at IS NULL AND m.queue_expired_at IS NULL AND m.action IS NULL AND m.rule_failures = '{}'::text[]
      AND m.first_queued_at > p_since AND m.score < p_floor
    GROUP BY 1
  ) x;

  RETURN jsonb_build_object('released', v_rel, 'expired', v_exp, 'below_floor', v_below, 'held_by_age', v_held);
END
$fn$;

REVOKE ALL ON FUNCTION public.release_queue(integer, integer, integer, integer, timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_queue(integer, integer, integer, integer, timestamptz, integer) TO service_role;
COMMENT ON FUNCTION public.release_queue(integer, integer, integer, integer, timestamptz, integer) IS
  'Nightly Job Queue release (20261127; lib/pipeline/queueRelease.ts): per client at most p_limit of the p_floor+ matches posted within p_max_posted_days, NULL posted_at held, a deadline today or later exempt (20261207) (deadline within 7 days at p_deadline_min+ first), then expires matches unreleased after p_expire_nights SUCCESSFUL release nights (queue_release_nights, 20261202). Returns per-client released/deadline, expired, below_floor (arrived since p_since), held_by_age. Service role only.';

NOTIFY pgrst, 'reload schema';

COMMIT;

-- Verify (one row, every column true):
-- SELECT
--   to_regprocedure('public.release_queue(integer, integer, integer, integer, timestamptz)') IS NULL AS old_signature_gone,
--   to_regprocedure('public.release_queue(integer, integer, integer, integer, timestamptz, integer)') IS NOT NULL AS new_signature,
--   pg_get_functiondef('public.release_queue(integer, integer, integer, integer, timestamptz, integer)'::regprocedure) LIKE '%p_max_posted_days%' AS age_filter,
--   pg_get_functiondef('public.release_queue(integer, integer, integer, integer, timestamptz, integer)'::regprocedure) LIKE '%held_by_age%' AS held_count,
--   pg_get_functiondef('public.release_queue(integer, integer, integer, integer, timestamptz, integer)'::regprocedure) LIKE '%statement_timeout%60s%' AS timeout_kept,
--   has_function_privilege('anon', 'public.release_queue(integer, integer, integer, integer, timestamptz, integer)', 'EXECUTE') = false AS anon_cannot_run;
