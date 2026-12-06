// Run: npx tsx lib/intel/jobs.test.ts
//
// The Intel Jobs grouping (lib/intel/jobs.ts) on made-up saves shaped like the
// real cases in tests/intel/results/jobs-dedupe-report.txt.

import { groupJobs, htmlToText, namesOnePosting, postingCount, postingKey, type JobSave } from "./jobs"

let failures = 0
function ok(label: string, cond: boolean, detail?: unknown) {
  if (!cond) { failures++; console.error(`  FAIL  ${label}`, detail ?? "") }
  else console.log(`  ok    ${label}`)
}

let n = 0
const s = (x: Partial<JobSave>): JobSave => ({
  id: `s${++n}`, companyId: "acme", clientId: `c${n}`, title: "Analyst", url: null, savedAt: `2026-11-${String(10 + n).padStart(2, "0")}T00:00:00Z`,
  location: null, aiCities: null, workMode: null, role: null, ...x,
})
const one = (saves: JobSave[]) => groupJobs(saves).length === 1

// posting keys
ok("linkedin: view url and currentJobId are one posting", postingKey("https://www.linkedin.com/jobs/view/marketing-intern-4470167687/?trk=x") === postingKey("https://linkedin.com/jobs/search/?currentJobId=4470167687&keywords=a"))
ok("greenhouse: with and without gh_jid are one posting",
  postingKey("https://job-boards.greenhouse.io/spacex/jobs/8621771002") === "greenhouse/8621771002" &&
  postingKey("https://job-boards.greenhouse.io/spacex/jobs/8621771002?gh_jid=8621771002") === "greenhouse/8621771002")
ok("tracking params dropped", postingKey("https://jobs.lever.co/teamsnap/2b251a2a-d278-48a1-84fd-a9bbd9e39b10?utm_source=x") === postingKey("https://jobs.lever.co/teamsnap/2b251a2a-d278-48a1-84fd-a9bbd9e39b10/"))
ok("share redirect names no posting", !namesOnePosting(postingKey("https://www.ziprecruiter.com/job-redirect/share?x=1")))
ok("careers home page names no posting", !namesOnePosting(postingKey("https://wrapbook.com/careers")))
ok("not a web link", postingKey("javascript:alert(1)") === null && postingKey("not a url") === null)

// the rule
ok("same company + title joins (case and punctuation ignored)", one([s({ title: "Marketing Intern" }), s({ title: "marketing intern!" })]))
ok("city does not split", one([s({ title: "Copywriter", location: "Brooklyn, NY" }), s({ title: "Copywriter" })]))
ok("same posting link joins different titles", one([
  s({ title: "Global Communications Intern", url: "https://www.linkedin.com/jobs/view/4464896074" }),
  s({ title: "Communications Intern", url: "https://www.linkedin.com/jobs/view/4464896074/" }),
]))
ok("same posting link joins two companies", one([
  s({ companyId: "marsh", title: "Analyst - Boston", url: "https://careers.marsh.com/global/en/job/r_360634/x" }),
  s({ companyId: "mercer", title: "Consulting Analyst", url: "https://careers.marsh.com/global/en/job/r_360634/x" }),
]))
ok("share redirect does not join different jobs", groupJobs([
  s({ title: "Operations Associate", url: "https://www.ziprecruiter.com/job-redirect/share" }),
  s({ title: "Marketing Intern", url: "https://www.ziprecruiter.com/job-redirect/share" }),
]).length === 2)
ok("placeholder titles do not join", groupJobs([s({ title: "(Unknown Role)" }), s({ title: "(Unknown Role)" })]).length === 2)
ok("a title that is a link does not join on title", groupJobs([s({ title: "https://x.com/jobs/1" }), s({ title: "https://x.com/jobs/1" })]).length === 2)
ok("different companies, same title stay apart", groupJobs([s({ companyId: "a", title: "Analyst" }), s({ companyId: "b", title: "Analyst" })]).length === 2)
ok("chains: title joins A-B, link joins B-C", one([
  s({ title: "Analyst", url: "https://jobs.lever.co/x/11111111-aaaa" }),
  s({ title: "Analyst", url: null }),
  s({ title: "Strategy Analyst", url: "https://jobs.lever.co/x/11111111-aaaa" }),
]))

// the row
n = 0
const rows = groupJobs([
  s({ id: "old", clientId: "c1", title: "Analyst", url: "https://jobs.lever.co/acme/aaaa1111-bbbb", savedAt: "2026-11-01T00:00:00Z", location: "Chicago, IL" }),
  s({ id: "mid", clientId: "c2", title: "Analyst", url: "https://jobs.lever.co/acme/cccc2222-dddd", savedAt: "2026-11-05T00:00:00Z", aiCities: ["New York, NY"] }),
  s({ id: "new", clientId: "c1", title: "Analyst", url: "https://jobs.lever.co/acme/cccc2222-dddd?utm=1", savedAt: "2026-11-09T00:00:00Z", aiCities: ["New York, NY"] }),
])
const r = rows[0]
ok("one row", rows.length === 1, rows.length)
ok("key is the oldest save", r.key === "old", r.key)
ok("clients counted once each", r.clients === 2, r.clients)
ok("saves counted", r.saves === 3)
ok("last saved is the newest", r.lastSaved === "2026-11-09T00:00:00Z")
ok("two different links: 2 postings, newest first", postingCount(r) === 2 && r.links[0].includes("cccc2222"), r.links)
ok("clientIds: distinct, newest first", r.clientIds.join() === "c1,c2", r.clientIds)
ok("city is the most common", r.city === "New York, NY", r.city)
ok("filters see every save", r.savedJobs.length === 3 && r.savedJobs.some((j) => j.regions.includes("Midwest")))
const careersOnly = groupJobs([s({ title: "Designer", url: "https://acme.com/careers" }), s({ title: "Designer", url: "https://jobs.lever.co/acme/eeee3333-ffff" })])[0]
ok("a careers page is not a second posting", postingCount(careersOnly) === 1 && careersOnly.links[0].includes("lever"), careersOnly.links)
const urlTitle = groupJobs([s({ title: "https://snagajob.com/jobs/1305373937", url: "https://www.snagajob.com/jobs/1305373937" }), s({ title: "Communications Assistant Intern", url: "https://www.snagajob.com/jobs/1305373937" })])
ok("joined by link, the real title wins over a pasted link", urlTitle.length === 1 && urlTitle[0].title === "Communications Assistant Intern", urlTitle)

// board descriptions: HTML (often entity-encoded) shown as plain text
ok("plain text passes through", htmlToText("Line one\n\nLine two & more") === "Line one\n\nLine two & more")
ok("tags become lines and bullets", htmlToText("<p>About us</p><ul><li>Build</li><li>Ship</li></ul>") === "About us\n\n• Build\n• Ship", htmlToText("<p>About us</p><ul><li>Build</li><li>Ship</li></ul>"))
ok("entity-encoded HTML is decoded", htmlToText("&lt;p&gt;R&amp;amp;D&nbsp;team&lt;/p&gt;") === "R&D team", htmlToText("&lt;p&gt;R&amp;amp;D&nbsp;team&lt;/p&gt;"))

// a job a coach added in Intel (no client, its own link) joins a client's save of the same posting
{
  const coach = s({ clientId: null, byCoach: true, title: "Brand Manager", url: "https://boards.greenhouse.io/acme/jobs/9988776" })
  const client = s({ title: "Brand Mgr", url: "https://job-boards.greenhouse.io/acme/jobs/9988776?gh_jid=9988776" })
  const g = groupJobs([coach, client])
  ok("coach-added job joins a client save by link", g.length === 1 && g[0].byCoach && g[0].clients === 1 && g[0].clientIds.join() === client.clientId, g)
  ok("a client-only job is not by coach", !groupJobs([s({})])[0].byCoach)
}

console.log(failures ? `\n${failures} failed` : "\nall passed")
process.exit(failures ? 1 : 0)
