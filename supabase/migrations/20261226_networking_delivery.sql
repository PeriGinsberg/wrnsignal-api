-- 20261226_networking_delivery.sql
--
-- Networking campaign delivery replaces the per-client Networking Plan.
--
-- Deliver copies the fixed guide ("Cold Networking with SIGNAL") into the
-- client's Networking folder, files it visible in their library, emails them,
-- and ticks the same tasks the plan's Share did. One delivery per coaching
-- relationship. networking_plan_jobs is left as it is: old plans and their
-- history stay untouched.

CREATE TABLE IF NOT EXISTS public.networking_deliveries (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coach_client_id         uuid NOT NULL UNIQUE REFERENCES public.coach_clients(id) ON DELETE CASCADE,
  client_profile_id       uuid NOT NULL,
  delivered_by_id         uuid,
  drive_file_id           text,
  drive_file_url          text,
  drive_permission_id     text,
  document_id             uuid,
  delivered_at            timestamptz,
  client_email_sent_at    timestamptz,
  client_email_sent_count integer NOT NULL DEFAULT 0,
  client_email_to         text,
  client_email_error      text,
  ghl_error               text,
  error                   text,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_networking_deliveries_set_updated_at ON public.networking_deliveries;
CREATE TRIGGER trg_networking_deliveries_set_updated_at
  BEFORE UPDATE ON public.networking_deliveries
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Service role only, like networking_plan_jobs: no policy, so anon and
-- authenticated JWTs read nothing.
ALTER TABLE public.networking_deliveries ENABLE ROW LEVEL SECURITY;

-- Task renames. Library copies (templates and package activities) are renamed
-- outright. A client's own copies are renamed only while not finished, so a
-- finished task keeps the name it was done under.
UPDATE public.coach_task_templates SET title = 'Upload Campaign Workbook'  WHERE key = 'networking.upload_and_build';
UPDATE public.coach_task_templates SET title = 'Deliver Campaign to Client' WHERE key = 'networking.share_plan';

-- The Deliver button lives on the Import page now.
UPDATE public.coach_task_templates
  SET link_template = '/dashboard/network/import?client_profile_id={clientId}'
  WHERE key = 'networking.share_plan';

UPDATE public.coach_tasks t SET title = 'Upload Campaign Workbook'
  WHERE t.title = 'Upload Campaign and Build Plan' AND t.status = 'open';
UPDATE public.coach_tasks t SET title = 'Deliver Campaign to Client',
    link = replace(t.link, '/dashboard/network?', '/dashboard/network/import?')
  WHERE t.title = 'Share Plan with Client' AND t.status = 'open';

UPDATE public.coach_milestone_activities SET name = CASE lower(name)
    WHEN 'upload campaign and build plan'                 THEN 'Upload campaign workbook'
    WHEN 'share plan with client'                         THEN 'Deliver campaign to client'
    WHEN 'book review networking plan session (optional)' THEN 'Book Networking Campaign review (optional)'
    WHEN 'run review networking plan session'             THEN 'Run Networking Campaign review'
  END
  WHERE lower(name) IN ('upload campaign and build plan', 'share plan with client',
    'book review networking plan session (optional)', 'run review networking plan session');

UPDATE public.coach_client_engagement_activities SET name = CASE lower(name)
    WHEN 'upload campaign and build plan'                 THEN 'Upload campaign workbook'
    WHEN 'share plan with client'                         THEN 'Deliver campaign to client'
    WHEN 'book review networking plan session (optional)' THEN 'Book Networking Campaign review (optional)'
    WHEN 'run review networking plan session'             THEN 'Run Networking Campaign review'
  END
  WHERE lower(name) IN ('upload campaign and build plan', 'share plan with client',
    'book review networking plan session (optional)', 'run review networking plan session')
    AND state NOT IN ('done', 'skipped', 'not_needed');

NOTIFY pgrst, 'reload schema';

-- Rollback:
--   DROP TABLE IF EXISTS public.networking_deliveries;
--   (task names: reverse the CASE maps above)
