// lib/network-tracker/client-workbook.ts
// The client networking workbook: tabs Read Me, Contacts, Segments, Messages.
// Recognises one, reads its Segments and Messages tabs into rows SIGNAL can
// store, and reports what will not load. Pure: parsing a grid in, rows and
// issues out. The Contacts tab still goes through the ordinary import
// (import-load / import-resolve), so dedupe and company matching are the same
// for a workbook as for any spreadsheet.
//
// See docs/network-tracker/client-workbook-import.md.

import {
  ALL_SET,
  LIBRARY_KINDS,
  normSet,
  resolveLibraryMessage,
  type Channel,
  type LibraryKind,
  type LibraryMessage,
  type SegmentDefault,
} from "./message-library"

/** The workbook's Kind → SIGNAL's network_actions.type. */
export const WORKBOOK_KIND_TO_TYPE: Record<string, LibraryKind> = {
  "touch 1": "touch_1",
  "touch 2": "touch_2",
  "touch 3": "touch_3",
  "recruiter": "application_note",
  "thank-you": "thank_you",
}

const squash = (s: string | null | undefined) => (s ?? "").trim().toLowerCase().replace(/\s+/g, " ")

/**
 * A workbook Kind, or null if it is not one SIGNAL knows. Also accepts the
 * SIGNAL key itself ("touch_2") and the SIGNAL label ("Recruiter note"), so a
 * library exported back out of SIGNAL round-trips. "Thank you" without the
 * hyphen is the same word, not a new kind.
 */
export function mapWorkbookKind(raw: string | null | undefined): LibraryKind | null {
  const s = squash(raw)
  if (!s) return null
  if (WORKBOOK_KIND_TO_TYPE[s]) return WORKBOOK_KIND_TO_TYPE[s]
  if (s === "thank you") return "thank_you"
  if (s === "recruiter note") return "application_note"
  return (LIBRARY_KINDS as string[]).includes(s) ? (s as LibraryKind) : null
}

export function mapChannel(raw: string | null | undefined): Channel | null {
  const s = squash(raw).replace(/[^a-z]/g, "")
  if (s === "email") return "email"
  if (s === "linkedin") return "linkedin"
  return null
}

export type WorkbookSheets = { contacts: string; segments: string; messages: string }

/** The three tab names, as the file spells them, when all three are present. */
export function detectClientWorkbook(sheets: string[]): WorkbookSheets | null {
  const find = (name: string) => sheets.find((s) => squash(s) === name)
  const contacts = find("contacts")
  const segments = find("segments")
  const messages = find("messages")
  return contacts && segments && messages ? { contacts, segments, messages } : null
}

export type IssueLevel = "error" | "warning"
export type WorkbookIssue = { tab: "Contacts" | "Segments" | "Messages"; row: number | null; level: IssueLevel; message: string }

/**
 * The header row: the first of the top ten rows that holds every required
 * column. Not detectHeaderRow's scoring, because the Messages tab's data rows
 * are long paragraphs and its header is the only thing worth finding.
 */
function headerIndex(grid: string[][], required: string[]): { row: number; col: Record<string, number> } | null {
  for (let r = 0; r < Math.min(10, grid.length); r++) {
    const cells = (grid[r] ?? []).map(squash)
    if (required.every((h) => cells.includes(h))) {
      const col: Record<string, number> = {}
      cells.forEach((c, i) => { if (c && !(c in col)) col[c] = i })
      return { row: r, col }
    }
  }
  return null
}

const cellAt = (row: string[], i: number | undefined) => (i === undefined ? "" : (row[i] ?? "").toString().trim())
const orNull = (s: string) => (s ? s : null)

export type SegmentRow = SegmentDefault & { description: string | null }

export function parseSegments(grid: string[][]): { rows: SegmentRow[]; issues: WorkbookIssue[] } {
  const issues: WorkbookIssue[] = []
  const h = headerIndex(grid, ["segment", "default message set"])
  if (!h) {
    issues.push({ tab: "Segments", row: null, level: "error", message: 'No header row with "Segment" and "Default Message Set". Segments were not loaded.' })
    return { rows: [], issues }
  }
  const rows: SegmentRow[] = []
  const seen = new Map<string, number>()
  grid.slice(h.row + 1).forEach((row, i) => {
    const rowNum = h.row + 2 + i
    if (!row.some((c) => (c ?? "").toString().trim())) return
    const name = cellAt(row, h.col["segment"])
    if (!name) {
      issues.push({ tab: "Segments", row: rowNum, level: "error", message: "No segment name; row skipped." })
      return
    }
    const key = normSet(name)
    if (seen.has(key)) {
      issues.push({ tab: "Segments", row: rowNum, level: "error", message: `"${name}" repeats row ${seen.get(key)}; row skipped.` })
      return
    }
    seen.set(key, rowNum)
    rows.push({
      name,
      description: orNull(cellAt(row, h.col["description"])),
      default_message_set: orNull(cellAt(row, h.col["default message set"])),
    })
  })
  return { rows, issues }
}

export function parseMessages(grid: string[][]): { rows: LibraryMessage[]; issues: WorkbookIssue[] } {
  const issues: WorkbookIssue[] = []
  const h = headerIndex(grid, ["message set", "channel", "kind", "body"])
  if (!h) {
    issues.push({ tab: "Messages", row: null, level: "error", message: 'No header row with "Message Set", "Channel", "Kind" and "Body". Messages were not loaded.' })
    return { rows: [], issues }
  }
  const rows: LibraryMessage[] = []
  const seen = new Map<string, number>()
  grid.slice(h.row + 1).forEach((row, i) => {
    const rowNum = h.row + 2 + i
    if (!row.some((c) => (c ?? "").toString().trim())) return
    const set = cellAt(row, h.col["message set"])
    const channelRaw = cellAt(row, h.col["channel"])
    const kindRaw = cellAt(row, h.col["kind"])
    const body = cellAt(row, h.col["body"])
    const skip = (why: string) => issues.push({ tab: "Messages", row: rowNum, level: "error", message: `${why}; row skipped.` })
    if (!set) return skip("No Message Set")
    const channel = mapChannel(channelRaw)
    if (!channel) return skip(`Channel "${channelRaw}" is not Email or LinkedIn`)
    const kind = mapWorkbookKind(kindRaw)
    if (!kind) return skip(`Kind "${kindRaw}" is not one of Touch 1, Touch 2, Touch 3, Recruiter, Thank-you`)
    if (!body) return skip("No Body")
    const key = `${normSet(set)}|${channel}|${kind}`
    if (seen.has(key)) return skip(`"${set}" / ${channelRaw} / ${kindRaw} repeats row ${seen.get(key)}`)
    seen.set(key, rowNum)
    rows.push({
      message_set: set,
      channel,
      kind,
      when_label: orNull(cellAt(row, h.col["when"])),
      subject: orNull(cellAt(row, h.col["subject"])),
      body,
      how_to_use: orNull(cellAt(row, h.col["how to use"])),
    })
  })
  return { rows, issues }
}

export type WorkbookContact = {
  rowNum: number
  display: string
  segment: string
  messageSet: string
  preferredChannel: Channel | null
}

/**
 * Cross-tab checks: the things a coach would otherwise find one draft at a
 * time. Warnings, not errors: the contacts still import, and a missing message
 * just means that draft opens empty.
 */
export function validateWorkbook(args: {
  contacts: WorkbookContact[]
  segments: SegmentDefault[]
  library: LibraryMessage[]
}): { issues: WorkbookIssue[]; touch1Ready: number; touch1Missing: number } {
  const { contacts, segments, library } = args
  const issues: WorkbookIssue[] = []
  const sets = new Set(library.map((m) => normSet(m.message_set)))
  const segs = new Set(segments.map((s) => normSet(s.name)))

  for (const s of segments) {
    if (s.default_message_set && !sets.has(normSet(s.default_message_set))) {
      issues.push({ tab: "Segments", row: null, level: "warning", message: `Segment "${s.name}" defaults to "${s.default_message_set}", which has no messages.` })
    }
  }
  if (library.length && !sets.has(normSet(ALL_SET))) {
    issues.push({ tab: "Messages", row: null, level: "warning", message: 'No "All" message set, so there is no fallback for Touch 2, Touch 3, Recruiter or Thank-you.' })
  }

  let touch1Ready = 0
  let touch1Missing = 0
  for (const c of contacts) {
    if (c.messageSet && !sets.has(normSet(c.messageSet))) {
      issues.push({ tab: "Contacts", row: c.rowNum, level: "warning", message: `${c.display}: Message Set "${c.messageSet}" has no messages; drafts fall back to the segment default, then "All".` })
    }
    if (c.segment && segments.length && !segs.has(normSet(c.segment))) {
      issues.push({ tab: "Contacts", row: c.rowNum, level: "warning", message: `${c.display}: Segment "${c.segment}" is not on the Segments tab.` })
    }
    const hit = resolveLibraryMessage({
      library, segments,
      contact: { message_set: c.messageSet, segment: c.segment },
      channel: c.preferredChannel ?? "email", kind: "touch_1",
    })
    if (hit) touch1Ready++
    else {
      touch1Missing++
      issues.push({ tab: "Contacts", row: c.rowNum, level: "warning", message: `${c.display}: no Touch 1 for ${c.preferredChannel ?? "email"} in their set, their segment's default, or "All".` })
    }
  }
  return { issues, touch1Ready, touch1Missing }
}
