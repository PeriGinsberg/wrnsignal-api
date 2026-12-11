// lib/intel/filters.ts
//
// The Company Intel list filters (Step 3 of docs/intel-tagging-plan.md): role,
// industry, region, metro, has contacts, saved since; and the list sort. Pure, so it is tested on
// made-up companies (lib/intel/filters.test.ts).
//
// Role, region, metro and saved since describe a saved job, so they apply TOGETHER to
// one job: "Brand marketing in the Northeast since September" finds companies
// with a Brand marketing job in the Northeast saved since September, not one
// company that has each of those on different jobs. Industry and has contacts
// describe the company.
//
// A company a coach added in Intel can carry its own metro (coach_metro,
// 20261225). The Metro filter matches a saved job's metro OR that one, so the
// company shows under its metro even before any job is saved there.

import type { Metro, Region } from "./regions"

export type FilterJob = { role: string | null; regions: Region[]; metros: Metro[]; saved: string }

/**
 * A saved job's role for the Role filter and its counts. A title-only job (no
 * description anywhere, so its role tag is a guess from the title) has none
 * there (Peri, 2026-12-06); it still counts for region, metro, saved since,
 * the job totals and the company page, where it shows the Title only chip.
 */
export const filterRole = (j: { role_tag: string | null; title_only: boolean | null }) => (j.title_only === true ? null : j.role_tag)
export type FilterCompany = { industry: string[]; contacts: number; savedJobs: FilterJob[]; metro?: string | null }

export const SINCE = [
  { key: "any", label: "Any time", days: null },
  { key: "7", label: "Last 7 days", days: 7 },
  { key: "14", label: "Last 14 days", days: 14 },
  { key: "30", label: "Last 30 days", days: 30 },
  { key: "90", label: "Last 90 days", days: 90 },
  { key: "180", label: "Last 6 months", days: 182 },
  { key: "365", label: "Last 12 months", days: 365 },
] as const
export type SinceKey = (typeof SINCE)[number]["key"]

export type IntelFilters = { role: string; industry: string; region: string; metro: string; since: SinceKey; hasContacts: boolean }
export const NO_FILTERS: IntelFilters = { role: "", industry: "", region: "", metro: "", since: "any", hasContacts: false }

export const jobFiltersOn = (f: IntelFilters) => !!(f.role || f.region || f.metro || f.since !== "any")
export const anyFilterOn = (f: IntelFilters) => jobFiltersOn(f) || !!f.industry || f.hasContacts

/** The company's saved jobs that pass role, region and saved since. */
export function matchingJobs(c: FilterCompany, f: IntelFilters, now = Date.now()): number {
  const days = SINCE.find((s) => s.key === f.since)?.days ?? null
  const from = days === null ? null : new Date(now - days * 86_400_000).toISOString()
  return c.savedJobs.filter((j) =>
    (!f.role || j.role === f.role) &&
    (!f.region || j.regions.includes(f.region as Region)) &&
    (!f.metro || j.metros.includes(f.metro as Metro) || c.metro === f.metro) &&
    (!from || j.saved >= from)).length
}

export function companyMatches(c: FilterCompany, f: IntelFilters, now = Date.now()): boolean {
  if (f.industry && !c.industry.includes(f.industry)) return false
  if (f.hasContacts && c.contacts === 0) return false
  if (!jobFiltersOn(f) || matchingJobs(c, f, now) > 0) return true
  // only Metro is on and the coach set this company's metro: it shows with no saved job
  return !!f.metro && c.metro === f.metro && !f.role && !f.region && f.since === "any"
}

// ── sort ──────────────────────────────────────────────────────────────────────
// "most" is most matching saved jobs while a job filter is on, and most saved
// jobs otherwise (every saved job matches when none is on); ties go to more
// contacts, then A to Z.
export const SORTS = [
  { key: "most", label: "Most matching jobs" },
  { key: "az", label: "A to Z" },
  { key: "za", label: "Z to A" },
] as const
export type SortKey = (typeof SORTS)[number]["key"]

export function sortRows<R extends { name: string; contacts: number; matching: number }>(rows: R[], sort: SortKey): R[] {
  const byName = (a: R, b: R) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
  const out = [...rows]
  if (sort === "az") return out.sort(byName)
  if (sort === "za") return out.sort((a, b) => byName(b, a))
  return out.sort((a, b) => b.matching - a.matching || b.contacts - a.contacts || byName(a, b))
}
