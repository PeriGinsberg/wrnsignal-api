-- 20261224_client_workbook_import.sql
-- The client networking workbook (tabs: Read Me, Contacts, Segments, Messages)
-- becomes importable as a whole, and its message library prefills drafts.
-- See docs/network-tracker/client-workbook-import.md.
--
-- Four changes, all additive:
--   1. network_contacts gets the four workbook columns SIGNAL had no home for.
--   2. network_actions.type gains 'application_note' ("Recruiter note").
--   3. network_segments: a client's segments and each one's default message set.
--   4. network_message_library: a client's messages keyed by
--      (message set, channel, kind), with "All" as the fallback set.
--
-- SAFE OVER EXISTING ROWS: every new contact column is nullable with no default,
-- and the type constraint only widens. Nothing is backfilled.
--
-- ROLLBACK (only if nothing has been written with the new shape):
--   DROP TABLE public.network_message_library; DROP TABLE public.network_segments;
--   ALTER TABLE public.network_contacts DROP COLUMN message_set, DROP COLUMN in_common,
--     DROP COLUMN preferred_channel, DROP COLUMN email_status;
--   then re-add network_actions_type_check without 'application_note' (fails if
--   any row already uses it, which is the point).

-- ── 1. contact columns ──────────────────────────────────────────────────────
ALTER TABLE public.network_contacts
  -- Which message set this person gets. Free text, matched case-insensitively
  -- against network_message_library.message_set; NULL falls back to the
  -- segment's default, then to "All".
  ADD COLUMN IF NOT EXISTS message_set       text,
  -- The shared tie ("Duke", "Tri Delt"). Fills [Something in Common]. Kept apart
  -- from additional_info, which is a personalization SENTENCE, not a short noun.
  ADD COLUMN IF NOT EXISTS in_common         text,
  -- Which channel the composer opens on for this person.
  ADD COLUMN IF NOT EXISTS preferred_channel text,
  -- Provenance from the list build (ZeroBounce): valid, catch-all, unknown, …
  -- Information only; nothing branches on it. No CHECK, because the vocabulary
  -- belongs to the verifier, not to SIGNAL.
  ADD COLUMN IF NOT EXISTS email_status      text;

ALTER TABLE public.network_contacts
  DROP CONSTRAINT IF EXISTS network_contacts_preferred_channel_check;
ALTER TABLE public.network_contacts
  ADD CONSTRAINT network_contacts_preferred_channel_check
    CHECK (preferred_channel IS NULL OR preferred_channel IN ('email','linkedin'));

-- ── 2. the new Kind ─────────────────────────────────────────────────────────
-- 'application_note': a note to a recruiter about a role the client applied
-- for. Implies no stage and is not part of the touch sequence; see
-- lib/network-tracker/action-semantics.ts.
ALTER TABLE public.network_actions
  DROP CONSTRAINT IF EXISTS network_actions_type_check;
ALTER TABLE public.network_actions
  ADD CONSTRAINT network_actions_type_check CHECK (type IN (
    'touch_1','touch_2','touch_3','intro_request','thank_you',
    'connection_request','engage_on_post','chat_scheduled','chat_done',
    'ask','note_logged','note','other','application_note'));

-- ── 3. segments ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.network_segments (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_profile_id   uuid NOT NULL REFERENCES public.client_profiles(id) ON DELETE CASCADE,
  name                text NOT NULL,
  description         text,
  default_message_set text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  -- Plain columns, not lower(): the import upserts onto this, and PostgREST's
  -- on_conflict needs a real constraint. Case-insensitive duplicates are caught
  -- by the importer's validation instead.
  CONSTRAINT uq_network_segments_client_name UNIQUE (client_profile_id, name)
);

DROP TRIGGER IF EXISTS network_segments_set_updated_at ON public.network_segments;
CREATE TRIGGER network_segments_set_updated_at
  BEFORE UPDATE ON public.network_segments
  FOR EACH ROW EXECUTE FUNCTION public.network_set_updated_at();

ALTER TABLE public.network_segments ENABLE ROW LEVEL SECURITY;

-- ── 4. message library ──────────────────────────────────────────────────────
-- BODIES AND SUBJECTS ARE STORED LITERAL, brackets included, exactly as
-- network_templates does: [First Name] resolves at render, [Role title] is the
-- writer's to fill. Nothing here may normalise bracket text.
CREATE TABLE IF NOT EXISTS public.network_message_library (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_profile_id uuid NOT NULL REFERENCES public.client_profiles(id) ON DELETE CASCADE,
  message_set       text NOT NULL,             -- "Beauty Leader", "Recruiter", "All", …
  channel           text NOT NULL CHECK (channel IN ('email','linkedin')),
  kind              text NOT NULL CHECK (kind IN (
                      'touch_1','touch_2','touch_3','thank_you','application_note')),
  when_label        text,                      -- "Day 0", "About Day 7", …
  subject           text,
  body              text NOT NULL,
  how_to_use        text,
  source_file       text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_network_message_library_key UNIQUE (client_profile_id, message_set, channel, kind)
);

CREATE INDEX IF NOT EXISTS idx_network_message_library_owner
  ON public.network_message_library (client_profile_id);

DROP TRIGGER IF EXISTS network_message_library_set_updated_at ON public.network_message_library;
CREATE TRIGGER network_message_library_set_updated_at
  BEFORE UPDATE ON public.network_message_library
  FOR EACH ROW EXECUTE FUNCTION public.network_set_updated_at();

-- RLS mirrors the other network tables: belt-and-braces, the API is the real guard.
ALTER TABLE public.network_message_library ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
