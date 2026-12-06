// lib/intel/exportFile.ts
//
// Reads what "Export for Erin" needs and writes the .xlsx (server only). Rows
// come from exportRows (lib/intel/export.ts). Used by
// app/api/coach/intel/export/route.ts.
import type { SupabaseClient } from "@supabase/supabase-js"
import writeXlsxFile from "write-excel-file/node"
import { all } from "./plan"
import { jobMetros } from "./regions"
import { COMPANY_HEADER, CONTACT_HEADER, exportRows, type ExportCompany, type ExportContact } from "./export"
export { exportFileName } from "./export"

/** The workbook for these companies (page order kept; merged or unknown ids dropped). */
export async function buildExport(sb: SupabaseClient, ids: string[]): Promise<Buffer> {
  // Read everything once (about 2,500 companies on prod), as the list route does.
  const [cos, evidence, contacts, gives] = await Promise.all([
    all<ExportCompany & { merged_into_id: string | null; coach_metro: string | null }>(sb, "intel_companies", "id, name, industry_tags, domain, merged_into_id, coach_metro"),
    all<{ company_id: string; ai_cities: string[] | null; location: string | null }>(sb, "intel_job_evidence", "id, company_id, ai_cities, location"),
    all<Omit<ExportContact, "company_id"> & { company_id: string | null }>(sb, "intel_contacts", "id, company_id, first_name, last_name, title, email, linkedin_url"),
    all<{ contact_id: string; given_at: string }>(sb, "intel_contact_gives", "id, contact_id, given_at"),
  ])
  // A merged company's rows count for the company it was merged into, as on the list.
  const mergedInto = new Map(cos.filter((c) => c.merged_into_id).map((c) => [c.id, c.merged_into_id!]))
  const home = (id: string) => { let x = id; for (let i = 0; i < 10 && mergedInto.has(x); i++) x = mergedInto.get(x)!; return x }

  const byId = new Map(cos.map((c) => [c.id, c]))
  const companies = [...new Set(ids)].map((id) => byId.get(id)).filter((c): c is NonNullable<typeof c> => !!c && !c.merged_into_id)
  const wanted = new Set(companies.map((c) => c.id))

  // Each company's metros from its saved jobs, most saved jobs first.
  const metroCount = new Map<string, Map<string, number>>()
  for (const e of evidence) {
    const id = home(e.company_id)
    if (!wanted.has(id)) continue
    const m = metroCount.get(id) ?? new Map<string, number>()
    for (const x of jobMetros(e)) m.set(x, (m.get(x) ?? 0) + 1)
    metroCount.set(id, m)
  }
  // the coach-set metro (company added in Intel) first, then its saved jobs' metros
  const metros = new Map(companies.map((c) => {
    const fromJobs = [...(metroCount.get(c.id) ?? [])].sort((a, b) => b[1] - a[1]).map(([x]) => x)
    return [c.id, [...new Set([c.coach_metro, ...fromJobs].filter((x): x is string => !!x))]]
  }))

  const atCompanies = contacts
    .filter((c) => c.company_id && wanted.has(home(c.company_id)))
    .map((c) => ({ ...c, company_id: home(c.company_id!) }))
  const want = new Set(atCompanies.map((c) => c.id))
  const givenAt = new Map<string, string[]>()
  for (const g of gives) if (want.has(g.contact_id)) givenAt.set(g.contact_id, [...(givenAt.get(g.contact_id) ?? []), g.given_at])

  const rows = exportRows({ companies, metros, contacts: atCompanies, gives: givenAt })
  const head = (h: readonly string[]) => h.map((value) => ({ value, fontWeight: "bold" as const }))
  const sheet = (name: string, header: readonly string[], data: string[][], widths: number[]) => ({
    sheet: name,
    data: [head(header), ...data.map((r) => r.map((value) => (value ? { value } : null)))],
    columns: widths.map((width) => ({ width })),
  })
  return writeXlsxFile([
    sheet("Companies", COMPANY_HEADER, rows.companies, [36, 30, 36, 30]),
    sheet("Contacts", CONTACT_HEADER, rows.contacts, [32, 16, 18, 32, 32, 42, 22, 16, 16]),
  ]).toBuffer()
}
