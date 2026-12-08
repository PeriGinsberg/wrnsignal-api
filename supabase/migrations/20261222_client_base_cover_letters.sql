-- Base cover letter per client (coach only). Cover letter generation rewrites
-- from this letter for each new job. Its own table, not a client_profiles
-- column: the client app reads client_profiles with select *, and the cover
-- letter route scans client_profiles text columns for a writing sample.
-- Service role only (RLS on, no policies). Re-runnable.

create table if not exists public.client_base_cover_letters (
  client_profile_id uuid primary key references public.client_profiles(id) on delete cascade,
  letter_text       text not null,
  written_for       text,
  source            text not null default 'paste',
  source_filename   text,
  updated_by        uuid references public.client_profiles(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'client_base_cover_letters_source_check') then
    alter table public.client_base_cover_letters
      add constraint client_base_cover_letters_source_check check (source in ('paste', 'docx', 'pdf', 'txt'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'client_base_cover_letters_length_check') then
    alter table public.client_base_cover_letters
      add constraint client_base_cover_letters_length_check check (char_length(letter_text) between 1 and 60000);
  end if;
end $$;

alter table public.client_base_cover_letters enable row level security;

grant select, insert, update, delete on public.client_base_cover_letters to service_role;
