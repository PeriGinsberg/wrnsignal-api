// lib/network-tracker/import-load.ts
// The two things the preview and the commit both need and must agree on: how a
// mapped grid becomes SourceRows, and what the board currently holds. Shared so
// that "what the preview promised" and "what the commit did" cannot drift.

import { type SupabaseClient } from "@supabase/supabase-js"
import { resolveImportedName } from "./parse-name"
import type { ImportField } from "./import-fields"
import type { ExistingCompany, ExistingContact, SourceRow } from "./import-resolve"

/** Build one SourceRow per data row, using the confirmed column mapping. */
export function buildSourceRows(
  rows: string[][],
  mapping: (ImportField | null)[],
  headerRow: number,
): SourceRow[] {
  const col = (f: ImportField) => mapping.indexOf(f)
  const cell = (row: string[], i: number) => (i >= 0 ? (row[i] ?? "").toString().trim() : "")

  return rows.map((row, r) => {
    // Explicit first/last wins over a single combined name column, matching the
    // client-run importer.
    let first = ""
    let last = ""
    if (col("first_name") >= 0 || col("last_name") >= 0) {
      first = cell(row, col("first_name"))
      last = cell(row, col("last_name"))
    } else if (col("name") >= 0) {
      const resolved = resolveImportedName(cell(row, col("name")))
      first = resolved.first_name
      last = resolved.last_name
    }

    return {
      rowNum: headerRow + 2 + r, // 1-based spreadsheet row
      company: cell(row, col("company")),
      first,
      last,
      title: cell(row, col("title")),
      email: cell(row, col("email")),
      linkedin: cell(row, col("linkedin_url")),
      domain: cell(row, col("company_domain")),
      // Optional columns a client's own spreadsheet may carry. Unmapped reads
      // as "" here and becomes the locked default in resolveImport; mapping one
      // and having it silently dropped is the bug this restores.
      segment: cell(row, col("segment")),
      priority: cell(row, col("priority")),
      relationship: cell(row, col("relationship")),
      additionalInfo: cell(row, col("additional_info")),
      // The client networking workbook's columns (client-workbook-import.md).
      messageSet: cell(row, col("message_set")),
      inCommon: cell(row, col("in_common")),
      alum: cell(row, col("alum")),
      preferredChannel: cell(row, col("preferred_channel")),
      emailStatus: cell(row, col("email_status")),
    }
  })
}

/** Everything on the board that a dedupe decision depends on. */
export async function loadBoardState(
  supabase: SupabaseClient,
  subjectId: string,
): Promise<{ companies: ExistingCompany[]; contacts: ExistingContact[] }> {
  const [{ data: companies, error: coErr }, { data: contacts, error: cErr }] = await Promise.all([
    supabase.from("network_companies").select("id, name, domain, aliases").eq("client_profile_id", subjectId),
    supabase
      .from("network_contacts")
      .select("id, first_name, last_name, company_id, email, title, linkedin_url, segment, priority, relationship, additional_info, message_set, in_common, preferred_channel, email_status")
      .eq("client_profile_id", subjectId),
  ])
  // A failed read must not read as an empty board: that would turn every
  // existing contact into a fresh create.
  if (coErr) throw new Error(`Could not read companies: ${coErr.message}`)
  if (cErr) throw new Error(`Could not read contacts: ${cErr.message}`)
  return { companies: companies ?? [], contacts: contacts ?? [] }
}

/**
 * The name of the board being written to, read from the AUTHORIZED subject id
 * rather than from anything the page sent. The confirm step is only worth
 * having if the name it shows comes from the same place the write goes.
 */
export async function loadSubjectName(supabase: SupabaseClient, subjectId: string): Promise<string | null> {
  const { data } = await supabase.from("client_profiles").select("name, email").eq("id", subjectId).maybeSingle()
  return data?.name || data?.email || null
}
