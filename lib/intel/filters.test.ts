// Run: npx tsx lib/intel/filters.test.ts
//
// The Company Intel list filters (lib/intel/filters.ts) on made-up companies.

import { NO_FILTERS, anyFilterOn, companyMatches, filterRole, matchingJobs, sortRows, type FilterCompany, type IntelFilters } from "./filters"

let failures = 0
function ok(label: string, cond: boolean, detail?: unknown) {
  if (!cond) { failures++; console.error(`  FAIL  ${label}`, detail ?? "") }
  else console.log(`  ok    ${label}`)
}

const NOW = Date.parse("2026-12-04T12:00:00Z")
const f = (x: Partial<IntelFilters>): IntelFilters => ({ ...NO_FILTERS, ...x })
const acme: FilterCompany = {
  industry: ["Consumer goods"], contacts: 2,
  savedJobs: [
    { role: "Brand marketing", regions: ["Northeast"], metros: ["NYC area"], saved: "2026-11-20T00:00:00Z" },
    { role: "Sales", regions: ["Midwest", "Remote"], metros: ["Chicago"], saved: "2026-06-01T00:00:00Z" },
    { role: "Brand marketing", regions: ["West"], metros: [], saved: "2025-12-01T00:00:00Z" },
  ],
}
const quiet: FilterCompany = { industry: [], contacts: 0, savedJobs: [] }

console.log("\nNo filters")
ok("everything shows", companyMatches(acme, NO_FILTERS, NOW) && companyMatches(quiet, NO_FILTERS, NOW))
ok("nothing is on", !anyFilterOn(NO_FILTERS))

console.log("\nCompany filters")
ok("industry match", companyMatches(acme, f({ industry: "Consumer goods" }), NOW))
ok("industry miss", !companyMatches(acme, f({ industry: "Sports" }), NOW))
ok("has contacts", companyMatches(acme, f({ hasContacts: true }), NOW) && !companyMatches(quiet, f({ hasContacts: true }), NOW))

console.log("\nJob filters")
ok("role", matchingJobs(acme, f({ role: "Brand marketing" }), NOW) === 2)
ok("region, from any of a job's regions", matchingJobs(acme, f({ region: "Remote" }), NOW) === 1)
ok("saved since", matchingJobs(acme, f({ since: "90" }), NOW) === 1 && matchingJobs(acme, f({ since: "365" }), NOW) === 2)
ok("role and region on the SAME job", !companyMatches(acme, f({ role: "Sales", region: "Northeast" }), NOW))
ok("role, region and since together", companyMatches(acme, f({ role: "Brand marketing", region: "Northeast", since: "30" }), NOW))
ok("old job does not count for a recent window", !companyMatches(acme, f({ role: "Brand marketing", region: "West", since: "180" }), NOW))
ok("a company with no saved jobs drops out under a job filter", !companyMatches(quiet, f({ since: "365" }), NOW))
ok("job and company filters combine", companyMatches(acme, f({ role: "Sales", industry: "Consumer goods", hasContacts: true }), NOW))

console.log("\nMetro")
ok("metro", matchingJobs(acme, f({ metro: "Chicago" }), NOW) === 1)
ok("metro and role on the SAME job", !companyMatches(acme, f({ metro: "Chicago", role: "Brand marketing" }), NOW))
ok("metro is a job filter", anyFilterOn(f({ metro: "NYC area" })))

console.log("\nSort")
const rows = [
  { name: "beta", contacts: 0, matching: 2 }, { name: "Alpha", contacts: 5, matching: 2 }, { name: "Gamma", contacts: 0, matching: 9 },
]
ok("A to Z, case ignored", sortRows(rows, "az").map((r) => r.name).join() === "Alpha,beta,Gamma")
ok("Z to A", sortRows(rows, "za").map((r) => r.name).join() === "Gamma,beta,Alpha")
ok("most matching, then contacts, then name", sortRows(rows, "most").map((r) => r.name).join() === "Gamma,Alpha,beta")
ok("sorting leaves the input alone", rows[0].name === "beta")

console.log("\nTitle-only jobs and the Role filter")
const guess = { role: filterRole({ role_tag: "Brand marketing", title_only: true }), regions: ["Northeast"] as any, metros: [] as any, saved: "2026-11-01" }
const real = { role: filterRole({ role_tag: "Brand marketing", title_only: false }), regions: [] as any, metros: [] as any, saved: "2026-11-01" }
ok("a title-only job has no role for the filter", guess.role === null && real.role === "Brand marketing")
ok("not tagged yet (NULL) keeps its role", filterRole({ role_tag: "Recruiting", title_only: null }) === "Recruiting")
const onlyGuess: FilterCompany = { industry: [], contacts: 0, savedJobs: [guess] }
ok("a company with only a title-only job misses the Role filter", !companyMatches(onlyGuess, f({ role: "Brand marketing" }), NOW))
ok("but still matches Region", companyMatches(onlyGuess, f({ region: "Northeast" }), NOW))
ok("and still shows with no filters", companyMatches(onlyGuess, NO_FILTERS, NOW))

console.log("\nCoach-set metro (company added in Intel)")
const added: FilterCompany = { industry: [], contacts: 0, savedJobs: [], metro: "Boston" }
const addedWithJob: FilterCompany = { industry: [], contacts: 0, metro: "Boston",
  savedJobs: [{ role: "Sales", regions: ["Northeast"], metros: ["NYC area"], saved: "2026-12-01T00:00:00Z" }] }
ok("no saved job, its metro picked: shows", companyMatches(added, f({ metro: "Boston" }), NOW))
ok("another metro: hidden", !companyMatches(added, f({ metro: "Chicago" }), NOW))
ok("no saved job, Metro plus a time range: hidden", !companyMatches(added, f({ metro: "Boston", since: "14" }), NOW))
ok("a job in another metro matches through the coach metro", matchingJobs(addedWithJob, f({ metro: "Boston" }), NOW) === 1)
ok("job metro still matches too", companyMatches(addedWithJob, f({ metro: "NYC area" }), NOW))
ok("coach metro with role: the job must have the role", companyMatches(addedWithJob, f({ metro: "Boston", role: "Sales" }), NOW) && !companyMatches(addedWithJob, f({ metro: "Boston", role: "Finance" }), NOW))
ok("a company without a coach metro is unchanged", !companyMatches(quiet, f({ metro: "Boston" }), NOW))

if (failures) { console.error(`\n${failures} failed`); process.exit(1) }
console.log("\nall passed")
