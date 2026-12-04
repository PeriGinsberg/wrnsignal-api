# Company Intel: Claude tagging plan (Step 2)

Goal: every saved job in Company Intel carries a role tag, a city and a work mode, and every company carries one or two industry tags, so the Company Intel list can filter by role, industry and region (Step 3).

## What is tagged, and from what

| Field | On | Read from | Values |
|---|---|---|---|
| role tag | saved job (`intel_job_evidence`) | job title + full job description | one of the 37 tags in `lib/intel/roles.ts`, or "No role tag" |
| cities | saved job | full job description | every stated job location, in the order named, each "City, ST" (US) or "City, Country"; empty when none is stated |
| work mode | saved job | full job description | remote, hybrid, onsite, not stated |
| industry | company (`intel_companies.industry_tags`, exists) | name, website, up to 5 saved titles, one description excerpt | one or two tags (never more) from the 30-tag industry list in `lib/intel/roles.ts` (approved 2026-12-04), or "Not clear" |

- Descriptions: 2,059 of 2,309 saved jobs have one (all from JobFit runs, median 3,400 characters). The other 250 get a role tag from the title alone and no cities.
- Region is derived from the cities in code; a job listed in several cities matches every region they fall in (state to region lookup), not by Claude.

## Rules

- City rule (approved 2026-12-04): only a stated job location counts; a headquarters line, an office list or a pay disclosure does not. When a posting lists several job locations, all of them are stored (Peri, 2026-12-04). When the description states no job location, the saved job keeps its existing location. Claude's first city fills only where every SIGNAL source is empty, after the saved job, the JobFit city and the job queue posting in `lib/intel/location.ts`. Industry edits made on the company page win over Claude's tags.
- Every tag stores the model and the date, so a re-run or a model change can be traced and redone.
- Nothing is tagged twice: a job or company that already has a tag is skipped unless the run is told to redo it.

## Storage (proposed migration, not written yet)

- `intel_job_evidence`: `role_tag text`, `ai_cities text[]` (all stated job locations; empty array when none), `work_mode text`, `tagged_by text` (model), `tagged_at timestamptz`.
- `intel_companies`: `industry_tags` already exists; add `industry_source text` ('claude' or 'edited') and `industry_tagged_at timestamptz`.
- Role tags as text checked against a list in code, not a database enum, so a later list change is a code change plus a re-tag, not a migration.

## When tagging runs

- New saved jobs: the nightly intel sync tags the evidence rows it creates that night (one call each), and any new company. Doing it in the nightly sync instead of at save time keeps the client's save fast and puts every Claude call in one place with one cost log. A job saved today is tagged by tomorrow morning.
- Backfill: one run over the existing rows through the Message Batches API (half price, results within 24 hours), with a dry run first that reports counts and cost before anything is written.

## The 50-row test (this step)

`tests/intel/tag-test.ts`. Read-only: no database writes.

- A fixed sample of 50 saved jobs (same rows every run) and their companies, tagged by Claude Opus 5.5 and Claude Haiku 5.5, effort low on both.
- Report at `tests/intel/results/tag-test-<date>.md` (gitignored): measured tokens and cost per model, the full-run projection (2,309 jobs + 2,452 companies, standard and Batch API), how often the two models agree, then every job with both models' answers and the full description, and every company with both models' industry tags. Each row has a "Right?" column for Peri.
- No server-side refusal fallback in the test, so each answer is from the model named. A refusal shows as a failed row. The production run adds the fallback.

Decision after the test: Peri marks the rows. Go to the backfill when role tags are right on at least 45 of 50 and no city is invented, with the model Peri picks from the measured accuracy and cost.

## Not in this step

- The filter UI (Step 3).
- Mapping clients' typed roles to tags automatically (Step 3, from `docs/intel-role-list.md`).
