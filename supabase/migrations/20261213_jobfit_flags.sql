-- 20261213_jobfit_flags.sql
-- JobFit Flags: a coach flags a Source-a-Job result they think is wrong.
-- Nothing goes to the client's tracker and no client email is sent. Peri is
-- emailed at once and works the list from /dashboard/coach/jobfit-flags.
--
-- ADDITIVE. One new table. Server-only (service role); no client access.

BEGIN;

CREATE TABLE IF NOT EXISTS public.jobfit_flags (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_profile_id      uuid NOT NULL REFERENCES public.client_profiles(id) ON DELETE CASCADE,
  flagged_by_profile_id  uuid REFERENCES public.client_profiles(id) ON DELETE SET NULL,
  persona_id             uuid,
  job_title              text NOT NULL,
  company_name           text NOT NULL,
  job_url                text,
  job_description        text NOT NULL,
  -- The result exactly as the coach saw it when they flagged it.
  result_json            jsonb,
  decision               text,
  score                  integer,
  note                   text,
  status                 text NOT NULL DEFAULT 'new'
                         CHECK (status IN ('new','working','fixed','not_a_bug')),
  -- The most recent Re-run from the flags page, kept beside the original.
  latest_result_json     jsonb,
  rerun_at               timestamptz,
  -- Set when the job was later sent to the client from this flag.
  sent_at                timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_jobfit_flags_created ON public.jobfit_flags (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_jobfit_flags_client  ON public.jobfit_flags (client_profile_id);

ALTER TABLE public.jobfit_flags ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.jobfit_flags FROM anon, authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
