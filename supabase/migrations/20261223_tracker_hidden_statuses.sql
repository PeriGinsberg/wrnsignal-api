-- 20261223_tracker_hidden_statuses.sql
--
-- Job Tracker: a client or coach can mark a job Closed (the posting is gone)
-- or Not Interested. Both leave the default view and every next-action count;
-- "Show hidden" brings them back, and setting another status restores the job.
--
-- Constraint only. Who set it and when is the status history
-- (signal_applications_status_history.changed_by / changed_at), written by
-- every status writer through logStatusChange(); Restore reads the history's
-- from_status to put the job back where it was.
--
-- Rollback (only if no row holds a new value):
--   ALTER TABLE signal_applications DROP CONSTRAINT signal_applications_application_status_check;
--   ALTER TABLE signal_applications ADD CONSTRAINT signal_applications_application_status_check
--     CHECK (application_status IN ('saved','applied','interviewing','offer','rejected','withdrawn'));

ALTER TABLE public.signal_applications
  DROP CONSTRAINT IF EXISTS signal_applications_application_status_check;

ALTER TABLE public.signal_applications
  ADD CONSTRAINT signal_applications_application_status_check
  CHECK (application_status IN ('saved', 'applied', 'interviewing', 'offer', 'rejected', 'withdrawn', 'closed', 'not_interested'));
