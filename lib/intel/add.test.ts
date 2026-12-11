// Run: npx tsx lib/intel/add.test.ts
//
// Intel "Add without a client" (lib/intel/add.ts): the company lookup, which
// must match names the way the nightly sync does, and the input cleanup.

import { AddError, cleanDomain, cleanUrl, companyMatches, type LookupCompany } from "./add"
import { norm } from "./plan"

let failures = 0
function ok(label: string, cond: boolean, detail?: unknown) {
  if (!cond) { failures++; console.error(`  FAIL  ${label}`, detail ?? "") }
  else console.log(`  ok    ${label}`)
}
const throws = (f: () => unknown) => { try { f(); return false } catch (e) { return e instanceof AddError } }

const co = (id: string, name: string, x: Partial<LookupCompany> = {}): LookupCompany =>
  ({ id, name, name_norm: norm(name), domain: null, merged_into_id: null, status: "active", ...x })
const cos = [
  co("cap", "Capital One"),
  co("tap", "Tapestry"),
  co("tap2", "Tapestry, Inc.", { merged_into_id: "tap" }),
  co("old", "Old Brand", { status: "dropped" }),
  co("jpm", "JPMorgan Chase"),
  co("gs", "Goldman Sachs"),
]
const aliases = [{ alias_norm: "chase", company_id: "jpm" }, { alias_norm: "gs group", company_id: "gs" }]
const employer = [{ alias: "J.P. Morgan", canonical: "JPMorgan Chase" }]
const ids = (name: string) => companyMatches(name, cos, aliases, employer).map((m) => m.id).sort().join()

ok("exact name, any case and punctuation", ids("capital one") === "cap" && ids("CAPITAL-ONE") === "cap")
ok("legal words cleaned as the sync does", ids("Capital One, N.A.") === "cap" && ids("Capital One LLC") === "cap")
ok("a merged company's name finds the company kept", ids("Tapestry Inc") === "tap")
ok("a spelling (intel_company_aliases) finds its company", ids("Chase") === "jpm")
ok("employer_aliases canonical finds the company", ids("J.P. Morgan") === "jpm")
ok("a dropped company is not offered", ids("Old Brand") === "")
ok("no match for a new name", ids("Acme Rockets") === "")
ok("blank name matches nothing", ids("  ") === "")
ok("Goldman Sachs is not Capital One", ids("Goldman Sachs") === "gs")

ok("domain from a website", cleanDomain("https://www.Acme.com/careers?x=1") === "acme.com")
ok("bare domain kept", cleanDomain("jobs.acme.co.uk") === "jobs.acme.co.uk")
ok("blank domain is null", cleanDomain("  ") === null && cleanDomain(null) === null)
ok("not a domain is refused", throws(() => cleanDomain("acme")) && throws(() => cleanDomain("not a site")))
ok("url kept", cleanUrl(" https://boards.greenhouse.io/acme/jobs/123 ") === "https://boards.greenhouse.io/acme/jobs/123")
ok("non-web url refused", throws(() => cleanUrl("javascript:alert(1)")) && throws(() => cleanUrl("acme.com/jobs")))

console.log(failures ? `\n${failures} failed` : "\nall passed")
if (failures) process.exit(1)
