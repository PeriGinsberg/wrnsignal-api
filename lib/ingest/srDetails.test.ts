// Run: npx tsx lib/ingest/srDetails.test.ts
//
// SmartRecruiters descriptions (lib/ingest/srDetails.ts, smartrecruiters.ts
// detailText). Offline: fetch and Supabase are stubbed.

import { detailText } from "./smartrecruiters"
import { fillSmartRecruitersDetails } from "./srDetails"

let failures = 0
function ok(label: string, cond: boolean) {
  if (!cond) { failures++; console.error(`  FAIL  ${label}`) }
  else console.log(`  ok    ${label}`)
}

// ── detailText: the shape checked on AECOM2 (2026-11-29), HTML sections with titles
const ad = { jobAd: { sections: {
  companyDescription: { title: "Company Description", text: "<p>We build things.</p>" },
  jobDescription: { title: "Job Description", text: "<p><strong>Key responsibilities</strong></p><ul><li>Inspect</li><li>Report</li></ul>" },
  qualifications: { title: "Qualifications", text: "" },
  additionalInformation: { title: "Additional Information", text: "<div sr-tagline=\"\"></div><p>Hybrid.</p>" },
} } }
const t = detailText(ad)
ok("role first, company last", t.indexOf("Job Description") === 0 && t.lastIndexOf("Company Description") > t.indexOf("Additional Information"))
ok("HTML stripped, list kept", !t.includes("<") && t.includes("- Inspect") && t.includes("- Report"))
ok("empty section left out", !t.includes("Qualifications"))
ok("no job ad: empty text", detailText({}) === "" && detailText({ jobAd: { sections: { jobDescription: { title: "Job Description", text: "  " } } } }) === "")

// ── fillSmartRecruitersDetails: which postings, and what is written
const postings = [
  { id: "p-ok", org_slug: "AECOM2", source_job_id: "1" },
  { id: "p-empty", org_slug: "AECOM2", source_job_id: "2" },
  { id: "p-gone", org_slug: "AECOM2", source_job_id: "3" },
  { id: "p-err", org_slug: "AECOM2", source_job_id: "4" },
  { id: "p-failed-rules", org_slug: "AECOM2", source_job_id: "5" },
  { id: "p-decided", org_slug: "AECOM2", source_job_id: "6" },
]
// posting_matches rows that pass the filter (rule_failures = {}, action IS NULL): not p-failed-rules, not p-decided.
const passing = ["p-ok", "p-empty", "p-gone", "p-err"]
const updates: { id: string; patch: any }[] = []
const matchFilters: string[][] = []

function fakeSb() {
  return {
    from(table: string) {
      const f: string[] = []
      let ids: string[] = []
      let patch: any = null
      const q: any = {
        select: () => q, order: () => q, range: () => q, gte: () => q, not: () => q,
        eq: (c: string, v: any) => { f.push(`eq:${c}:${v}`); if (patch && c === "id") ids = [v]; return q },
        is: (c: string, v: any) => { f.push(`is:${c}:${v}`); return q },
        in: (_c: string, v: string[]) => { ids = v; return q },
        update: (p: any) => { patch = p; return q },
        then: (res: (v: unknown) => unknown) => {
          if (patch) { updates.push({ id: ids[0], patch }); return res({ error: null }) }
          if (table === "posting_matches") { matchFilters.push(f); return res({ data: ids.filter((i) => passing.includes(i)).map((posting_id) => ({ posting_id })), error: null }) }
          if (table === "postings" && ids.length) return res({ data: ids.map((id) => ({ id, raw: { id: "listed", name: "Inspector" } })), error: null })
          return res({ data: postings, error: null })
        },
      }
      return q
    },
  }
}

const realFetch = globalThis.fetch
globalThis.fetch = (async (url: string) => {
  const id = String(url).split("/").pop()
  const json = (body: any, status = 200) => new Response(JSON.stringify(body), { status, statusText: status === 200 ? "OK" : "ERR" })
  if (id === "1") return json(ad)
  if (id === "2") return json({ jobAd: { sections: {} } })
  if (id === "3") return json({ message: "not found" }, 404)
  if (id === "4") return json({ message: "bad request" }, 400)
  throw new Error(`unexpected fetch for ${url}`)
}) as any

;(async () => {
  const s = await fillSmartRecruitersDetails(fakeSb() as any, { concurrency: 2 })
  globalThis.fetch = realFetch
  const by = new Map(updates.map((u) => [u.id, u.patch]))
  ok("match filter: rules passed and undecided", matchFilters.every((f) => f.includes("eq:rule_failures:{}") && f.includes("is:action:null")))
  ok("only rule-passing, undecided postings are taken", s.eligible === 4 && s.picked === 4 && !by.has("p-failed-rules") && !by.has("p-decided"))
  ok("description stored in raw, list fields kept, stamped", by.get("p-ok")?.raw?.description === t && by.get("p-ok")?.raw?.name === "Inspector" && !!by.get("p-ok")?.detail_fetched_at)
  ok("ad with no text: stamped, raw untouched", s.empty === 1 && by.has("p-empty") && by.get("p-empty").raw === undefined && !!by.get("p-empty").detail_fetched_at)
  ok("404: stamped as gone, raw untouched", s.gone === 1 && by.get("p-gone")?.raw === undefined && !!by.get("p-gone")?.detail_fetched_at)
  ok("other failure: not stamped, so retried next run", !by.has("p-err") && s.errors.length === 1 && s.errors[0].id === "p-err")
  ok("counts close", s.withText + s.empty + s.gone + s.errors.length + s.deferred === s.picked)

  const past = await fillSmartRecruitersDetails(fakeSb() as any, { deadline: Date.now() - 1 })
  ok("deadline passed: nothing fetched, all deferred", past.deferred === past.picked && past.withText === 0)

  console.log(failures ? `\n${failures} failure(s)` : "\nall passed")
  if (failures) process.exit(1)
})()
