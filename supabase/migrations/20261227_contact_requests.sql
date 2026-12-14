-- 20261227_contact_requests.sql
-- "Request a contact from my coach", one row per request.
--
-- A client asks for a contact at the company a tracked job is linked to. The
-- lead coach is emailed, every coach who can reach the client sees the request
-- on the coach dashboard, and a coach closes it with "Notify client" once a
-- contact and a suggested message are on the client's board.
--
--   requested   open, waiting on a coach
--   notified    a coach added the contact + message and emailed the client
--
-- ONE OPEN REQUEST PER JOB (partial unique index below): a second press is a
-- duplicate, not a second request.
--
-- A deleted job takes its request with it (ON DELETE CASCADE): a request for a
-- job the client no longer tracks is nothing a coach should act on.
--
-- Server only: RLS on, no policies, so only the service role reads or writes it.
--
-- Additive; safe to run twice.

CREATE TABLE IF NOT EXISTS public.contact_requests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_profile_id  uuid NOT NULL REFERENCES public.client_profiles(id) ON DELETE CASCADE,
  application_id     uuid NOT NULL REFERENCES public.signal_applications(id) ON DELETE CASCADE,
  company_id         uuid REFERENCES public.network_companies(id) ON DELETE SET NULL,
  -- The lead relationship at request time: whose History the request lands in
  -- and whose coach was emailed.
  coach_client_id    uuid REFERENCES public.coach_clients(id) ON DELETE SET NULL,
  status             text NOT NULL DEFAULT 'requested'
                       CHECK (status IN ('requested', 'notified')),
  requested_at       timestamptz NOT NULL DEFAULT now(),
  -- Set by Notify client.
  contact_id         uuid REFERENCES public.network_contacts(id) ON DELETE SET NULL,
  message_action_id  uuid REFERENCES public.network_actions(id) ON DELETE SET NULL,
  notified_at        timestamptz,
  notified_by        uuid REFERENCES public.client_profiles(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS contact_requests_one_open_per_job
  ON public.contact_requests (application_id) WHERE status = 'requested';

CREATE INDEX IF NOT EXISTS contact_requests_client_status
  ON public.contact_requests (client_profile_id, status, requested_at DESC);

ALTER TABLE public.contact_requests ENABLE ROW LEVEL SECURITY;

-- Verify:
-- SELECT relrowsecurity FROM pg_class WHERE relname = 'contact_requests';  -- true
-- SELECT count(*) FROM public.contact_requests;                            -- 0
