-- 20261228_contact_requests_closed.sql
-- A coach can CLOSE an open contact request: no contact could be found, or
-- the client no longer needs one. No email goes to the client; the job page
-- says "Request closed by [coach] on [date]" and the client can ask again.
--
--   requested   open, waiting on a coach
--   notified    a coach added the contact and emailed the client
--   closed      a coach closed it without a contact (closed_by, closed_at)
--
-- Follows 20261227_contact_requests.sql. Additive; safe to run twice.

ALTER TABLE public.contact_requests
  DROP CONSTRAINT IF EXISTS contact_requests_status_check;
ALTER TABLE public.contact_requests
  ADD CONSTRAINT contact_requests_status_check
  CHECK (status IN ('requested', 'notified', 'closed'));

ALTER TABLE public.contact_requests
  ADD COLUMN IF NOT EXISTS closed_at timestamptz,
  ADD COLUMN IF NOT EXISTS closed_by uuid REFERENCES public.client_profiles(id) ON DELETE SET NULL;

-- Verify:
-- SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'contact_requests_status_check';
--   -- CHECK ((status = ANY (ARRAY['requested'::text, 'notified'::text, 'closed'::text])))
-- SELECT column_name FROM information_schema.columns
--   WHERE table_name = 'contact_requests' AND column_name IN ('closed_at', 'closed_by');  -- 2 rows
