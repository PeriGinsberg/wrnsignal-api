# Client networking workbook import

A client networking workbook has four tabs: **Read Me**, **Contacts**, **Segments**, **Messages**.
Importing it (Networking → Import, Contacts tab selected) loads the contacts through the
ordinary import and also saves the Segments and Messages tabs as the board's message library.
Drafts then open prefilled from that library.

Migration: `supabase/migrations/20261224_client_workbook_import.sql`.

## Contacts tab → network_contacts

| Workbook column | Column | Notes |
|---|---|---|
| Company, First Name, Last Name, Title, Email, LinkedIn, Domain, Segment, Priority | as the ordinary import | |
| Message Set | `message_set` | free text, matched case-insensitively |
| Something in Common | `in_common` | fills `[Something in Common]` |
| Preferred Channel | `preferred_channel` | `email` / `linkedin`; the channel a draft opens on |
| Email Status | `email_status` | information only |
| Alum | → `relationship` | Yes → `affinity` |
| Touch 1 ready? | not imported | a formula in the workbook |

Relationship: an explicit Relationship column wins; else Alum = Yes → `affinity`;
else Message Set "Recruiter" → `recruiter`; else `cold`.

## Messages tab → network_message_library

Keyed by (Message Set, Channel, Kind). Bodies and subjects are stored literally.

| Workbook Kind | `network_actions.type` |
|---|---|
| Touch 1 / 2 / 3 | `touch_1` / `touch_2` / `touch_3` |
| Recruiter | `application_note` ("Recruiter note", new) |
| Thank-you | `thank_you` |

`application_note` is pipeline activity but implies no stage.

## Segments tab → network_segments

Segment, Description, Default Message Set.

## Prefill

For a channel and kind, the first of these with a matching message wins:
1. the contact's Message Set
2. the Default Message Set of the contact's Segment
3. "All"

A new draft opens on the due step (touch_2, touch_3, thank_you; else Touch 1) and on the
preferred channel. Merge fields: `[First Name]`, `[Company]`, `[Something in Common]`, and
`[original subject]` (the subject of the contact's sent email Touch 1, "Re:" stripped).
Other bracketed prompts (`[Role title]`, `[link/ID]`) stay for the writer and are listed
above the draft. Changing Kind or Channel swaps the text only while it is unedited; an
existing draft is never overwritten.

## Re-import

The board's segments and library are upserted from the file and rows no longer in the file
are removed. A tab that parses to nothing does not wipe the existing library. Contacts are
never overwritten (ordinary import dedupe).

## Tests

- `lib/network-tracker/client-workbook.test.ts` (tsx). Set `CLIENT_WORKBOOK_FIXTURE` to a real
  workbook path to run the real-file block; client files stay out of the repo.
- `app/dashboard/network/contacts/[contactId]/MessageComposer.test.tsx` (vitest).
