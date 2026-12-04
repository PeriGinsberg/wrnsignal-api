# WRN Intel Database: Decisions (Dec 3, 2026)

Decided in a working session with Peri, using an HTML simulation built on real data (2,493 SIGNAL saved jobs, Sasha Haber and Gabrielle Condon networking workbooks, 10 researched program profiles).

Simulation (structure and flows only, not the look): https://claude.ai/artifact/HaSkx8FvAXoykKXS6KYwMz

## Goal

WRN becomes a data company. One shared database of companies, programs, jobs and contacts that every client search starts from, and that fills itself as a side effect of normal work. Peri and Erin stop rebuilding lists from scratch.

## Where it lives

- Inside SIGNAL, as one internal area in the Coaches Center (like Job Queue). Not visible to clients.
- The UI must match SIGNAL's existing design and components. The simulation sets the screens, sections and flows; SIGNAL sets the look.
- Peri is the only user for now (no separate Erin workflow in scope).

## Screens

**Search setup.** Start from a SIGNAL client (loads their target roles and regions) or run a search with no client. Pick one role at a time. Four choices only: role, field (set from the role, editable), job type, region. Kind of consulting and focus sit under "Refine". "Leave out these companies" under "More options". No notes, school, major or industry fields.

**Results.** Two collapsible sections: companies that hire for this, and companies to network into. Each row: company name, one tag, latest matching job and when seen; small markers for Program and relevant contacts. Consulting firms first, then newest. No summary numbers, no Next steps section. Check companies, then one of two actions:

- Upload for client: contacts grouped by company, each with a checkbox and "also given to" history. One button sends and marks as given.
- Start Erin's campaign: company list with domain, job board, existing contacts and why it is on the list.

**Company page**, in this order:

- Header: name, industry tag, locations tag, one-line description, job board link.
- Programs and timing: one row showing when applications open (only sourced months shaded), then "The program, as we know it": each program with its areas, timing, pay, who it is for, how they hire. Every fact shows its source and capture date.
- Jobs we have proof of: roles backed by saved jobs, with count, last seen and example; full job list on request. Roles only on a program page listed on one line.
- Contacts: role tag, "fits this search" mark, verified date, given to, status.
- Edit: description, industry, offices, application window, who it is for, and programs (add a program, set areas, timing, pay, source link). Edits show "edited by you" and win over research on refresh.

**Review.** Top 10 first (new profiles, then companies with most saved jobs). Each item is a plain Yes/No question; details on click. What the system handled on its own is collapsed at the bottom.

**Add company.** Paste a link, system drafts the profile, Peri checks and saves. Detects companies already in the database. "Type it in" opens a short form matching the company page.

## Data model: five things per company

- Industry (one or two tags, e.g. Financial services, Consulting firm)
- Locations (offices, plus where saved jobs were)
- Hires for (role tags filled automatically from saved jobs, with evidence)
- Programs (areas, application window, timing, pay, who it is for, sources)
- Contacts (role tag, verified date, given to)

Cut for v1: company type, size, founded, "clients in".

## Tagging rules

- Consulting firm is a company tag. Internal consulting is a role tag at non-consulting companies (e.g. Capital One strategy roles). Search can include either or both.
- Industry and Hires for are separate: Capital One is Financial services, and hires for Internal consulting, Business analyst, Finance.
- Programs carry areas, so a search can match a program even with no saved job there.
- Contacts carry a role tag from their title. Only contacts whose role fits the search, plus recruiters, go to a client.

## Contact rules

- Companies keep their value; contacts expire. Re-verify contacts older than 6 months.
- A contact goes to at most 2 students in 90 days.
- Sending to a client always marks contacts as given, in the same step.

## Two paths for a company reaching a client

- Client applies to a job in SIGNAL: company is added with no contacts. Build requirement: pull ready, relevant contacts from the database automatically; if none, create a task for Erin.
- Cold networking: Erin builds companies and contacts, uploaded before the client sees them. The database is her starting point.

## Cleanup rules (automatic, logged, undoable)

- Hiring platform saved as employer (e.g. "Rippling Recruiting"): take the employer from the job link. Match short link names to existing companies.
- No company name and no employer in the link: drop from the company database (stays on the client tracker).
- Spelling variants ("Tapestry" / "Tapestry, Inc."): merge.
- Two names whose jobs link to the same employer board: merge if they differ only by legal words; otherwise link as parent and brand. Ignore shared payroll or hiring software links.
- Link goes to hiring software that does not name the employer: keep the saved name. Link goes to a reposting site: mark as repost.
- Remaining duplicates: website lookup using job title as context (test settled 10 of 11 pairs). What is left goes to Review.
- Past postings are evidence with a capture date, not stored links. Only company job boards are kept as links. "Open now" shows only postings the nightly check confirms on the employer's own board.

## Company profile step (filling details)

- Runs once when a company enters the database; refreshes program timing yearly.
- Prefer the company's own pages; third-party facts marked lower confidence. Unfound fields stay "Not tagged yet".
- Start with companies that have proven early-career programs: 294 found in SIGNAL, 70 saved for 2+ clients. Pilot the first 25 to measure cost and quality.
- Cost estimate (to be measured in pilot): about $0.04 to $0.12 per profile on the API; all 294 program companies about $12 to $35. Billed on the API, separate from Peri's Claude plan.

## First build (proposed)

- Shared company list in SIGNAL, seeded from saved jobs with the cleanup rules.
- Contacts on those companies, imported from past workbooks, with verified date, role tag and given to.
- Read-only company page in the Coaches Center, in SIGNAL's design. Then: search, Review, Add company, profile pilot.

## Parked for the build

- Master role list (about 30 to 40 tags) with automatic matching of client roles typed in SIGNAL (100 clients currently use 349 different role names).
- Claude reads the city and the role tag from the full job description at save time, stores both on the job, and backfills existing jobs. (Most saved jobs have no city anywhere today: on prod 2026-12-04, 707 of 2,306 evidence rows had a place from the saved job, the JobFit city or the job queue posting.)
- Client names in exports so the client picker shows names.
- Erin's campaign script columns, so the Erin list drops straight in.
