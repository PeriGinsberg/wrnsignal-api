// lib/network-tracker/message-library.ts
// A client's message library: which message a draft opens with, and what it
// says once the contact's details are filled in. Pure, so the lookup and the
// prefill are tested without a database and the composer and the importer's
// "can every contact get a Touch 1?" check share one implementation.
//
// THE LOOKUP, in order, for a given channel and kind:
//   1. the contact's own message set
//   2. the default message set of the contact's segment
//   3. "All"
// The first set that has a message for that channel AND kind wins. A set that
// exists but lacks this kind is passed over, not treated as a dead end, because
// that is how the workbook is written: "Beauty Leader" has only a Touch 1, and
// its Touch 2 lives under "All".
//
// See docs/network-tracker/client-workbook-import.md.

import { renderTemplate } from "./templates"

/** The fallback message set. Compared case-insensitively like every set name. */
export const ALL_SET = "All"

export type LibraryKind = "touch_1" | "touch_2" | "touch_3" | "thank_you" | "application_note"
export const LIBRARY_KINDS: LibraryKind[] = ["touch_1", "touch_2", "touch_3", "thank_you", "application_note"]
export type Channel = "email" | "linkedin"

export type LibraryMessage = {
  message_set: string
  channel: Channel
  kind: LibraryKind
  when_label: string | null
  subject: string | null
  body: string
  how_to_use: string | null
}

export type SegmentDefault = { name: string; default_message_set: string | null }

export type LookupContact = { message_set?: string | null; segment?: string | null }

export type MatchedOn = "message_set" | "segment_default" | "all"

export type ResolvedMessage = { message: LibraryMessage; matchedOn: MatchedOn; set: string }

export const normSet = (s: string | null | undefined) => (s ?? "").trim().replace(/\s+/g, " ").toLowerCase()

/** The sets to try for a contact, in order, blanks and repeats removed. */
export function lookupChain(contact: LookupContact, segments: SegmentDefault[]): { set: string; matchedOn: MatchedOn }[] {
  const seg = segments.find((s) => normSet(s.name) === normSet(contact.segment) && normSet(s.name) !== "")
  const candidates: { set: string; matchedOn: MatchedOn }[] = [
    { set: contact.message_set ?? "", matchedOn: "message_set" },
    { set: seg?.default_message_set ?? "", matchedOn: "segment_default" },
    { set: ALL_SET, matchedOn: "all" },
  ]
  const seen = new Set<string>()
  return candidates.filter((c) => {
    const k = normSet(c.set)
    if (!k || seen.has(k)) return false
    seen.add(k)
    return true
  })
}

export function resolveLibraryMessage(args: {
  library: LibraryMessage[]
  segments: SegmentDefault[]
  contact: LookupContact
  channel: string
  kind: string
}): ResolvedMessage | null {
  const { library, segments, contact, channel, kind } = args
  for (const step of lookupChain(contact, segments)) {
    const hit = library.find(
      (m) => normSet(m.message_set) === normSet(step.set) && m.channel === channel && m.kind === kind,
    )
    if (hit) return { message: hit, matchedOn: step.matchedOn, set: hit.message_set }
  }
  return null
}

/**
 * The Kind a fresh draft opens on: the step the reminder engine says is due,
 * where that step is a message. Anything else (no due step, a reply to log, a
 * manual reminder) opens on Touch 1, which the writer can change.
 */
export function defaultKindFor(nextDueReason: string | null | undefined): LibraryKind {
  if (nextDueReason === "touch_2" || nextDueReason === "touch_3" || nextDueReason === "thank_you") return nextDueReason
  return "touch_1"
}

/**
 * The subject of the contact's sent email Touch 1, for [original subject].
 *
 * The newest one if there are several (a contact worked twice). Leading "Re:"
 * is stripped so a follow-up templated as "Re: [original subject]" never reads
 * "Re: Re: …". Drafts never count: an unsent subject is not a thread anyone can
 * reply in.
 */
export function originalSubjectFrom(
  actions: { type: string; status?: string | null; channel?: string | null; subject?: string | null; action_date?: string | null }[],
): string | null {
  const sent = actions
    .filter((a) => a.type === "touch_1" && a.status === "sent" && a.channel === "email" && (a.subject ?? "").trim())
    .sort((a, b) => (b.action_date ?? "").localeCompare(a.action_date ?? ""))
  const s = sent[0]?.subject?.trim()
  if (!s) return null
  return s.replace(/^(\s*re\s*:\s*)+/i, "").trim() || null
}

export type MergeContact = {
  first_name: string | null
  company_name: string | null
  in_common: string | null
  original_subject: string | null
}

export type Prefill = {
  subject: string
  body: string
  /** Merge fields with no value on this contact. Shown as _____ in the text. */
  unresolved: string[]
  /** Prompts the writer completes by hand ([Role title], …). Left bracketed. */
  toFill: string[]
}

/** Render a library message for one contact. Subject and body together. */
export function prefillFrom(message: LibraryMessage, merge: MergeContact): Prefill {
  const contact = {
    first_name: merge.first_name,
    company_name: merge.company_name,
    in_common: merge.in_common,
    original_subject: merge.original_subject,
  }
  const s = renderTemplate(message.subject ?? "", null, contact)
  const b = renderTemplate(message.body, null, contact)
  const uniq = (xs: string[]) => [...new Set(xs)]
  return {
    subject: s.text,
    body: b.text,
    unresolved: uniq([...s.unresolved, ...b.unresolved]),
    toFill: uniq([...s.toFill, ...b.toFill]),
  }
}
