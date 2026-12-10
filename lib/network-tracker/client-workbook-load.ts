// lib/network-tracker/client-workbook-load.ts
// SERVER-ONLY. The client networking workbook's Segments and Messages tabs:
// read from the uploaded file, saved to a client's board, and read back for
// the composer. The parsing rules live in client-workbook.ts (pure); this file
// is the I/O around them.

import { type SupabaseClient } from "@supabase/supabase-js"
import { parseFile } from "./import-parse"
import { detectClientWorkbook, parseMessages, parseSegments, type SegmentRow, type WorkbookIssue, type WorkbookSheets } from "./client-workbook"
import type { LibraryMessage } from "./message-library"

export type ParsedLibrary = {
  sheets: WorkbookSheets
  segments: SegmentRow[]
  messages: LibraryMessage[]
  issues: WorkbookIssue[]
}

/** Segments + Messages from a workbook file, or null when it is not one. */
export async function readClientWorkbook(buffer: Buffer, filename: string, sheetNames: string[]): Promise<ParsedLibrary | null> {
  const sheets = detectClientWorkbook(sheetNames)
  if (!sheets) return null
  const [seg, msg] = await Promise.all([
    parseFile(buffer, filename, sheets.segments),
    parseFile(buffer, filename, sheets.messages),
  ])
  const s = parseSegments(seg.grid)
  const m = parseMessages(msg.grid)
  return { sheets, segments: s.rows, messages: m.rows, issues: [...s.issues, ...m.issues] }
}

/**
 * Make the board's segments and library match the file.
 *
 * UPSERT, THEN DELETE WHAT THE FILE NO LONGER HAS. Not delete-then-insert:
 * there is no transaction here, and a failed insert after a delete would leave
 * the client with no library at all, so every draft would open empty. In this
 * order a failure part-way leaves the old rows plus whatever new ones landed.
 *
 * The workbook is the source of record for the library; a coach who edits a
 * message re-imports the workbook. (Editing in SIGNAL is not built.)
 */
export async function saveClientWorkbookLibrary(
  supabase: SupabaseClient,
  subjectId: string,
  parsed: ParsedLibrary,
  filename: string,
): Promise<{ segments: number; messages: number; segmentsRemoved: number; messagesRemoved: number }> {
  const now = new Date().toISOString()

  let segIds: string[] = []
  if (parsed.segments.length) {
    const { data, error } = await supabase
      .from("network_segments")
      .upsert(
        parsed.segments.map((s) => ({ client_profile_id: subjectId, ...s, updated_at: now })),
        { onConflict: "client_profile_id,name" },
      )
      .select("id")
    if (error) throw new Error(`network_segments upsert failed: ${error.message}`)
    segIds = (data ?? []).map((r: any) => r.id)
  }

  let msgIds: string[] = []
  if (parsed.messages.length) {
    const { data, error } = await supabase
      .from("network_message_library")
      .upsert(
        parsed.messages.map((m) => ({ client_profile_id: subjectId, ...m, source_file: filename, updated_at: now })),
        { onConflict: "client_profile_id,message_set,channel,kind" },
      )
      .select("id")
    if (error) throw new Error(`network_message_library upsert failed: ${error.message}`)
    msgIds = (data ?? []).map((r: any) => r.id)
  }

  const removeStale = async (table: string, keep: string[]) => {
    let q = supabase.from(table).delete().eq("client_profile_id", subjectId)
    if (keep.length) q = q.not("id", "in", `(${keep.join(",")})`)
    const { data, error } = await q.select("id")
    if (error) throw new Error(`${table} cleanup failed: ${error.message}`)
    return data?.length ?? 0
  }
  // A tab that parsed to nothing (a broken header, say) is NOT read as "delete
  // everything": that is a file problem the preview already reported, and
  // wiping a working library over it would be the worse outcome.
  const segmentsRemoved = parsed.segments.length ? await removeStale("network_segments", segIds) : 0
  const messagesRemoved = parsed.messages.length ? await removeStale("network_message_library", msgIds) : 0

  return { segments: segIds.length, messages: msgIds.length, segmentsRemoved, messagesRemoved }
}

/** The board's segments and library, for the composer. */
export async function loadLibrary(
  supabase: SupabaseClient,
  subjectId: string,
): Promise<{ segments: { name: string; default_message_set: string | null }[]; library: LibraryMessage[] }> {
  const [seg, lib] = await Promise.all([
    supabase.from("network_segments").select("name, default_message_set").eq("client_profile_id", subjectId),
    supabase
      .from("network_message_library")
      .select("message_set, channel, kind, when_label, subject, body, how_to_use")
      .eq("client_profile_id", subjectId),
  ])
  if (seg.error) throw new Error(`Could not read segments: ${seg.error.message}`)
  if (lib.error) throw new Error(`Could not read the message library: ${lib.error.message}`)
  return { segments: seg.data ?? [], library: (lib.data ?? []) as LibraryMessage[] }
}
