// lib/intel/export.ts
//
// "Export for Erin" on the Intel Companies tab: the rows of a two-sheet Excel
// file for the companies matching the page's filters. Pure, so it is tested
// without a database (export.test.ts); app/api/coach/intel/export/route.ts
// loads the rows and writes the file.
//
// Website and Domain: intel_companies holds only `domain` (no website column),
// so Website is https://<domain> when a domain is stored, blank otherwise, and
// Domain is the contact's company's stored domain. Junk placeholders ("None",
// "null", "N/A", ...) are written as blank cells.
import { displayName, giveStatus } from "./view"

export type ExportCompany = { id: string; name: string; industry_tags: string[] | null; domain: string | null }
export type ExportContact = { id: string; company_id: string; first_name: string; last_name: string; title: string | null; email: string | null; linkedin_url: string | null }

export const COMPANY_HEADER = ["Company", "Industry", "Metro", "Website"] as const
export const CONTACT_HEADER = ["Company", "First Name", "Last Name", "Title", "Email", "LinkedIn", "Domain", "At 2-in-90 limit", "Free again on"] as const

// "N/A" needs its slash: "Na" and "Nan" are real names.
const JUNK = /^(none|null|nil|undefined|n\/a|-+)$/i
/** Blank for empty or placeholder values like "None", "null", "N/A". */
export const cell = (v: string | null | undefined) => { const t = (v ?? "").trim(); return JUNK.test(t) ? "" : t }
/** https://<domain>, or the stored value when it is already a web address. */
export const website = (domain: string) => (!domain ? "" : /^https?:\/\//i.test(domain) ? domain : `https://${domain}`)

/** "Dec 24, 2026", the date only, in UTC so the server's zone doesn't shift it. */
export const exportDay = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })

/**
 * companies: in the page's order. metros: each company's metros from its saved
 * jobs. contacts: already moved to the company they count for (merges followed).
 * gives: given_at per contact.
 */
export function exportRows(p: {
  companies: ExportCompany[]; metros: Map<string, string[]>; contacts: ExportContact[]; gives: Map<string, string[]>; now?: number
}): { companies: string[][]; contacts: string[][] } {
  const now = p.now ?? Date.now()
  const byCompany = new Map<string, ExportContact[]>()
  for (const c of p.contacts) byCompany.set(c.company_id, [...(byCompany.get(c.company_id) ?? []), c])
  const companies: string[][] = []
  const contacts: string[][] = []
  for (const co of p.companies) {
    const name = displayName(co.name)
    const domain = cell(co.domain)
    companies.push([name, (co.industry_tags ?? []).map(cell).filter(Boolean).join(", "), (p.metros.get(co.id) ?? []).join(", "), website(domain)].map(cell))
    const people = (byCompany.get(co.id) ?? []).slice()
      .sort((a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name))
    for (const c of people) {
      const g = giveStatus(p.gives.get(c.id) ?? [], now)
      contacts.push([name, c.first_name, c.last_name, c.title, c.email, c.linkedin_url, domain,
        g.atLimit ? "Yes" : "No", g.freeOn ? exportDay(g.freeOn) : ""].map(cell))
    }
  }
  return { companies, contacts }
}

/** "intel-export-2026-12-06.xlsx" */
export const exportFileName = (now = new Date()) => `intel-export-${now.toISOString().slice(0, 10)}.xlsx`
