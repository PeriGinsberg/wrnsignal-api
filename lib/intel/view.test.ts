// Run: npx tsx lib/intel/view.test.ts
//
// The Company Intel page helpers (lib/intel/view.ts) on made-up rows.

import { boardUrl, displayName, giveStatus, mergeJobs, safeUrl, shortDate, groupRoles, isIntelViewer, roleKey, topLocations, verifyState, websiteUrl, type EvidenceRow } from "./view"

let failures = 0
function ok(label: string, cond: boolean, detail?: unknown) {
  if (!cond) { failures++; console.error(`  FAIL  ${label}`, detail ?? "") }
  else console.log(`  ok    ${label}`)
}

console.log("\nWho may open it")
ok("listed id may", isIntelViewer("p1", "p0, p1 ,p2"))
ok("unlisted id may not", !isIntelViewer("p3", "p0,p1"))
ok("unset list means nobody", !isIntelViewer("p1", undefined) && !isIntelViewer("p1", ""))
ok("no partial match", !isIntelViewer("p1", "p10"))

console.log("\nDisplay names")
ok("legal words dropped, case kept", displayName("Tapestry, Inc.") === "Tapestry" && displayName("Acme Holdings LLC") === "Acme Holdings")
ok("careers words and .jobs dropped", displayName("KPMG Careers") === "KPMG" && displayName("Lockheed Martin Jobs") === "Lockheed Martin" && displayName("Acme.jobs") === "Acme")
ok("dotted legal forms and dangling separators", displayName("Acme L.L.C.") === "Acme" && displayName("Initech - Careers") === "Initech")
ok("Workday code in front dropped", displayName("1000 Merck Sharp & Dohme LLC") === "Merck Sharp & Dohme")
ok("a name that is only a legal word is kept", displayName("Company") === "Company")
ok("numbers that are the name are kept", displayName("100 Thieves") === "100 Thieves" && displayName("84 Lumber") === "84 Lumber")
ok("a clean name is untouched", displayName("JPMorgan Chase") === "JPMorgan Chase")

console.log("\nDates")
const Y = Date.parse("2026-12-04T12:00:00Z")
ok("this year: month and day", shortDate("2026-05-29T12:00:00Z", Y) === "May 29")
ok("another year: with the year", shortDate("2025-05-29T12:00:00Z", Y) === "May 29, 2025")

console.log("\nRoles")
ok("case, punctuation and brackets ignored", roleKey("Analyst (Summer 2027)") === roleKey("analyst"))
ok("requisition numbers ignored", roleKey("Business Analyst R12345") === roleKey("Business Analyst") && roleKey("Business Analyst - JR-20417") === roleKey("Business Analyst"))
ok("different roles stay apart", roleKey("Business Analyst") !== roleKey("Data Analyst"))
const ev = (job_title: string | null, saved_at: string, location: string | null = null): EvidenceRow => ({ job_title, company_name: "Acme", location, saved_at })
const groups = groupRoles([
  ev("Business Analyst", "2026-10-01T00:00:00Z"), ev("business analyst (NYC)", "2026-11-05T00:00:00Z"),
  ev("Business Analyst", "2026-09-01T00:00:00Z"), ev("Data Analyst", "2026-11-20T00:00:00Z"), ev(null, "2026-11-21T00:00:00Z"),
])
ok("grouped by role, most saved first", groups.length === 2 && groups[0].count === 3 && groups[1].role === "Data Analyst", groups)
ok("the most used spelling names the role", groups[0].role === "Business Analyst")
ok("last seen and example come from the newest", groups[0].lastSeen === "2026-11-05T00:00:00Z" && groups[0].example === "business analyst (NYC)")
ok("a job with no title is left out", groups.reduce((n, g) => n + g.count, 0) === 4)
const ties = groupRoles([ev("B", "2026-01-01T00:00:00Z"), ev("A", "2026-02-01T00:00:00Z")])
ok("equal counts: most recent first", ties[0].role === "A")

console.log("\nLocations")
const locs = topLocations([ev("x", "2026-01-01", "New York, NY"), ev("x", "2026-01-01", "new york ny"), ev("x", "2026-01-01", "Boston, MA"), ev("x", "2026-01-01", " "), ev("x", "2026-01-01", null)])
ok("spellings merged, blanks dropped, most frequent first", locs.length === 2 && locs[0].location === "New York, NY" && locs[0].count === 2, locs)

console.log("\nOne row per job")
const job = (job_title: string | null, location: string | null, saved_at: string, client: string) => ({ job_title, location, saved_at, client })
const merged = mergeJobs([
  job("Analyst", "New York City", "2026-05-29T10:00:00Z", "Ana"), job("analyst", "new york city", "2026-05-29T18:00:00Z", "Ben"),
  job("Analyst", "New York City", "2026-05-29T19:00:00Z", "Ana"), job("Analyst", "Chicago", "2026-05-29T10:00:00Z", "Cy"),
  job("Analyst", "New York City", "2026-06-02T10:00:00Z", "Dee"),
])
ok("same title, location and day: one row", merged.length === 3, merged)
ok("counts distinct clients", merged.find((m) => m.location?.toLowerCase() === "new york city" && m.saved_at.startsWith("2026-05-29"))?.clients === 2)
ok("another location or day stays apart, newest first", merged[0].saved_at.startsWith("2026-06-02") && merged.some((m) => m.location === "Chicago" && m.clients === 1))

console.log("\nLinks")
ok("http links only", safeUrl(" https://www.linkedin.com/in/x ") === "https://www.linkedin.com/in/x" && safeUrl("javascript:alert(1)") === null && safeUrl(null) === null && safeUrl("Jane Doe") === null)
ok("a link saved without https gets it", safeUrl("linkedin.com/in/x") === "https://linkedin.com/in/x" && safeUrl("www.linkedin.com/in/x") === "https://www.linkedin.com/in/x")
ok("greenhouse board", boardUrl("greenhouse", "acme") === "https://job-boards.greenhouse.io/acme")
ok("subdomain board", boardUrl("bamboohr", "acme") === "https://acme.bamboohr.com/careers")
ok("workday has no link from a slug", boardUrl("workday", "acme") === null)
ok("an odd slug gives no link", boardUrl("lever", "acme/../x") === null && boardUrl("lever", null) === null)
ok("website from a bare domain", websiteUrl("acme.com") === "https://acme.com" && websiteUrl("https://www.acme.com/about") === "https://www.acme.com")
ok("no website from junk", websiteUrl("acme") === null && websiteUrl(null) === null)

console.log("\nGives and verification")
const NOW = Date.parse("2026-12-04T00:00:00Z")
ok("one give in 90 days: available", !giveStatus(["2026-11-01T00:00:00Z"], NOW).atLimit)
const lim = giveStatus(["2026-11-01T00:00:00Z", "2026-10-01T00:00:00Z", "2026-01-01T00:00:00Z"], NOW)
ok("two in 90 days: at limit, older gives ignored", lim.atLimit && lim.recent === 2, lim)
ok("free again 90 days after the older of the two", lim.freeOn === "2026-12-30T00:00:00.000Z", lim.freeOn)
ok("never verified", verifyState(null, NOW) === "never")
ok("verified 7 months ago: re-verify", verifyState("2026-05-01T00:00:00Z", NOW) === "stale")
ok("verified last month: current", verifyState("2026-11-01T00:00:00Z", NOW) === "current")

console.log(failures ? `\n${failures} FAILED` : "\nall passed")
if (failures) process.exit(1)
