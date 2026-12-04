// Run: npx tsx lib/intel/filters.test.ts
//
// The Company Intel list filters (lib/intel/filters.ts) on made-up companies.

import { NO_FILTERS, anyFilterOn, companyMatches, matchingJobs, type FilterCompany, type IntelFilters } from "./filters"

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
    { role: "Brand marketing", regions: ["Northeast"], saved: "2026-11-20T00:00:00Z" },
    { role: "Sales", regions: ["Midwest", "Remote"], saved: "2026-06-01T00:00:00Z" },
    { role: "Brand marketing", regions: ["West"], saved: "2025-12-01T00:00:00Z" },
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

if (failures) { console.error(`\n${failures} failed`); process.exit(1) }
console.log("\nall passed")
