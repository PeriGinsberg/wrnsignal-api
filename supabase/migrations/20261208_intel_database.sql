-- 20261208_intel_database.sql
-- Decisions: docs/intel-database-decisions.md
--
-- The shared company and contact database behind the Coaches Center intel
-- area. Today every company and contact belongs to one client
-- (network_companies / network_contacts.client_profile_id), so "Capital One"
-- exists once per client and nothing is shared. These tables are the shared
-- layer; the per-client rows link to it and are otherwise untouched.
--
-- ADDITIVE. Four new tables, three new nullable columns, no backfill here
-- (tests/intel/backfill.ts does that, dry run first). Every existing reader
-- and writer keeps working with the new columns NULL.
--
-- INTERNAL ONLY. RLS is enabled with NO policies: clients and coaches cannot
-- read these tables through PostgREST at all. Only coach API routes using the
-- service role touch them, and those routes do the coach check.
--
-- MERGES ARE A POINTER, NOT A MOVE. Merging "Tapestry, Inc." into "Tapestry"
-- sets merged_into_id on the loser. Aliases, contacts and links stay where they
-- are and readers follow the pointer, so undoing a merge is clearing one field.
-- Nothing has to be re-pointed back.

-- ---------------------------------------------------------------------------
-- 1. Companies
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.intel_companies (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name              text NOT NULL,
  name_norm         text GENERATED ALWAYS AS (public.ingest_norm_text(name)) STORED,
  domain            text,
  -- The company's own job board, the only job link kept (past postings are
  -- evidence with a capture date, not stored links). Same vocabulary as
  -- postings.source / postings.org_slug.
  board_source      text,
  board_slug        text,
  industry_tags     text[] NOT NULL DEFAULT '{}',
  -- Brand under a parent, e.g. two names on one employer board that differ by
  -- more than legal words.
  parent_company_id uuid REFERENCES public.intel_companies(id) ON DELETE SET NULL,
  merged_into_id    uuid REFERENCES public.intel_companies(id) ON DELETE SET NULL,
  status            text NOT NULL DEFAULT 'active'
                      CHECK (status IN ('active','repost','dropped')),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT intel_companies_name_not_blank CHECK (btrim(name) <> ''),
  CONSTRAINT intel_companies_not_own_parent CHECK (parent_company_id IS DISTINCT FROM id),
  CONSTRAINT intel_companies_not_merged_into_self CHECK (merged_into_id IS DISTINCT FROM id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_intel_companies_name_norm ON public.intel_companies (name_norm);
CREATE INDEX IF NOT EXISTS idx_intel_companies_merged_into
  ON public.intel_companies (merged_into_id) WHERE merged_into_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_intel_companies_board
  ON public.intel_companies (board_source, board_slug) WHERE board_slug IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 2. Aliases: every spelling that resolves to a company
-- ---------------------------------------------------------------------------
-- Same normalizer as employer_aliases and the postings fingerprint, so one
-- spelling means one thing everywhere. employer_aliases is the seed for the
-- spellings it already knows; it stays where it is for the ingest code.
CREATE TABLE IF NOT EXISTS public.intel_company_aliases (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES public.intel_companies(id) ON DELETE CASCADE,
  alias       text NOT NULL,
  alias_norm  text GENERATED ALWAYS AS (public.ingest_norm_text(alias)) STORED,
  source      text NOT NULL CHECK (source IN ('backfill','employer_aliases','link','manual')),
  note        text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT intel_company_aliases_not_blank CHECK (btrim(alias) <> ''),
  -- One spelling resolves to one company. A second mapping is a Review item.
  CONSTRAINT intel_company_aliases_alias_norm_unique UNIQUE (alias_norm)
);
CREATE INDEX IF NOT EXISTS idx_intel_company_aliases_company ON public.intel_company_aliases (company_id);

-- ---------------------------------------------------------------------------
-- 3. Contacts
-- ---------------------------------------------------------------------------
-- Only coach-added contacts are ever shared. The backfill takes every existing
-- network_contacts row (decided 2026-12-03, minus the ones Peri excludes from
-- the dry-run report); after that, only rows with created_by_role = 'coach'.
CREATE TABLE IF NOT EXISTS public.intel_contacts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Optional: a contact whose company was never recorded is still a contact.
  company_id    uuid REFERENCES public.intel_companies(id) ON DELETE SET NULL,
  first_name    text NOT NULL,
  last_name     text NOT NULL,
  title         text,
  email         text,
  linkedin_url  text,
  -- From the title. Plain text until the master role list exists (parked).
  role_tag      text,
  -- NULL means never verified, which is every backfilled contact: their age
  -- on a client board says nothing about whether they are still there.
  verified_at   timestamptz,
  source        text NOT NULL CHECK (source IN ('backfill','coach','workbook_import')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_intel_contacts_company ON public.intel_contacts (company_id);
-- One person per LinkedIn profile. Name-only duplicates are left to the
-- backfill and Review: two different John Smiths at one bank are real.
CREATE UNIQUE INDEX IF NOT EXISTS uq_intel_contacts_linkedin
  ON public.intel_contacts (lower(linkedin_url)) WHERE linkedin_url IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 4. Gives: which client each contact went to
-- ---------------------------------------------------------------------------
-- "At most 2 students in 90 days" is a count over this table, backfilled rows
-- included (decided 2026-12-03).
--
-- client_profile_id is SET NULL, not CASCADE (decided 2026-12-03): deleting a
-- client must not erase the fact that a contact was given out, or the limit
-- would undercount.
CREATE TABLE IF NOT EXISTS public.intel_contact_gives (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id         uuid NOT NULL REFERENCES public.intel_contacts(id) ON DELETE CASCADE,
  client_profile_id  uuid REFERENCES public.client_profiles(id) ON DELETE SET NULL,
  -- The copy on the client's board this give created (or, for the backfill,
  -- the row it came from).
  network_contact_id uuid REFERENCES public.network_contacts(id) ON DELETE SET NULL,
  given_at           timestamptz NOT NULL DEFAULT now(),
  given_by           uuid REFERENCES public.client_profiles(id) ON DELETE SET NULL,
  source             text NOT NULL DEFAULT 'send' CHECK (source IN ('send','backfill')),
  created_at         timestamptz NOT NULL DEFAULT now()
);
-- One give per contact per client. NULLs are distinct, so gives to deleted
-- clients all survive.
CREATE UNIQUE INDEX IF NOT EXISTS uq_intel_contact_gives_client
  ON public.intel_contact_gives (contact_id, client_profile_id);
CREATE INDEX IF NOT EXISTS idx_intel_contact_gives_recent
  ON public.intel_contact_gives (contact_id, given_at);

-- ---------------------------------------------------------------------------
-- 5. Links from the per-client rows
-- ---------------------------------------------------------------------------
-- All nullable, all SET NULL: removing a shared row unlinks, never deletes,
-- client data.
--
-- signal_applications links directly rather than through network_companies
-- because company_id is NULL on almost every application, and "Jobs we have
-- proof of" needs all of them. When an application has both and they
-- disagree, the board company's link wins and the pair goes to Review
-- (decided 2026-12-03). New saves are linked by a nightly job, not by the
-- several insert paths.
ALTER TABLE public.network_companies
  ADD COLUMN IF NOT EXISTS intel_company_id uuid REFERENCES public.intel_companies(id) ON DELETE SET NULL;
ALTER TABLE public.network_contacts
  ADD COLUMN IF NOT EXISTS intel_contact_id uuid REFERENCES public.intel_contacts(id) ON DELETE SET NULL;
ALTER TABLE public.signal_applications
  ADD COLUMN IF NOT EXISTS intel_company_id uuid REFERENCES public.intel_companies(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_network_companies_intel
  ON public.network_companies (intel_company_id) WHERE intel_company_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_network_contacts_intel
  ON public.network_contacts (intel_contact_id) WHERE intel_contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_signal_applications_intel
  ON public.signal_applications (intel_company_id) WHERE intel_company_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 6. updated_at, RLS
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.intel_set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at := now(); RETURN NEW; END $$;

DROP TRIGGER IF EXISTS intel_companies_set_updated_at ON public.intel_companies;
CREATE TRIGGER intel_companies_set_updated_at BEFORE UPDATE ON public.intel_companies
  FOR EACH ROW EXECUTE FUNCTION public.intel_set_updated_at();
DROP TRIGGER IF EXISTS intel_contacts_set_updated_at ON public.intel_contacts;
CREATE TRIGGER intel_contacts_set_updated_at BEFORE UPDATE ON public.intel_contacts
  FOR EACH ROW EXECUTE FUNCTION public.intel_set_updated_at();

ALTER TABLE public.intel_companies       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intel_company_aliases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intel_contacts        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intel_contact_gives   ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
