// tests/intel/filters-check.ts
// READ-ONLY. Runs the Company Intel list filters (lib/intel/filters.ts) on real
// data, the way the companies API builds it, and prints what a few filters
// find: option counts and sample companies. Company names only.
//   NODE_OPTIONS=--use-system-ca npx tsx tests/intel/filters-check.ts --target prod
import { all } from "../../lib/intel/plan"
import { jobMetros, jobRegions, METROS, REGIONS } from "../../lib/intel/regions"
import { NO_FILTERS, companyMatches, matchingJobs, type FilterCompany, type IntelFilters } from "../../lib/intel/filters"
import { connect } from "./cli"
async function main() {
  const { db } = connect()
  const cos = await all<{ id: string; name: string; industry_tags: string[] | null; merged_into_id: string | null; status: string }>(db, "intel_companies", "id, name, industry_tags, merged_into_id, status")
  const ev = await all<{ company_id: string; saved_at: string; role_tag: string | null; ai_cities: string[] | null; location: string | null; work_mode: string | null }>(db, "intel_job_evidence", "id, company_id, saved_at, role_tag, ai_cities, location, work_mode")
  const ct = await all<{ company_id: string | null }>(db, "intel_contacts", "id, company_id")
  const nContacts = new Map<string, number>(); for (const c of ct) if (c.company_id) nContacts.set(c.company_id, (nContacts.get(c.company_id) ?? 0) + 1)
  const list = cos.filter((c) => !c.merged_into_id && c.status === "active").map((c) => ({ name: c.name, industry: c.industry_tags ?? [], contacts: nContacts.get(c.id) ?? 0,
    savedJobs: ev.filter((e) => e.company_id === c.id).map((e) => ({ role: e.role_tag, regions: jobRegions(e), metros: jobMetros(e), saved: e.saved_at })) })) as (FilterCompany & { name: string })[]
  console.log(`companies ${list.length}; saved jobs with a region: ${list.flatMap((c) => c.savedJobs).filter((j) => j.regions.length).length} of ${ev.length}`)
  for (const r of REGIONS) console.log(`  ${r}: ${list.filter((c) => companyMatches(c, { ...NO_FILTERS, region: r })).length} companies`)
  for (const m of METROS) console.log(`  metro ${m}: ${list.filter((c) => companyMatches(c, { ...NO_FILTERS, metro: m })).length} companies`)
  const show = (label: string, f: Partial<IntelFilters>) => {
    const hit = list.filter((c) => companyMatches(c, { ...NO_FILTERS, ...f })).map((c) => ({ c, n: matchingJobs(c, { ...NO_FILTERS, ...f }) })).sort((a, b) => b.n - a.n)
    console.log(`\n${label}: ${hit.length} companies`); for (const { c, n } of hit.slice(0, 6)) console.log(`  ${c.name} (${n})`)
  }
  show("Brand marketing, Northeast", { role: "Brand marketing", region: "Northeast" })
  show("Management consulting, last 90 days", { role: "Management consulting", since: "90" })
  show("Industry Sports, has contacts", { industry: "Sports", hasContacts: true })
  show("Software engineering, West", { role: "Software engineering", region: "West" })
}
main()
