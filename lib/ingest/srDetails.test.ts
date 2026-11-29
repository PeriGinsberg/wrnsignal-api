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

// ── fillSmartRecruitersDetails: which postings, what is written, and batching
// Ids sort: p-decided, p-empty, p-err, p-failed-rules, p-gone, p-ok.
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
const timeout = { message: "canceling statement due to statement timeout" }

/**
 * A stand-in for the Supabase client. failMatches(ids, call) / failPostings(call)
 * return an error for that call, or null; calls count from 1 per kind.
 */
function fakeSb(o: { failMatches?: (ids: string[], call: number) => any; failPostings?: (call: number) => any } = {}) {
  const updates: { id: string; patch: any }[] = []
  const matchFilters: string[][] = []
  let matchCalls = 0, postingCalls = 0
  const sb = {
    from(table: string) {
      const f: string[] = []
      let ids: string[] = []
      let patch: any = null
      let after: string | null = null
      let lim = Infinity
      const q: any = {
        select: () => q, order: () => q, gte: () => q, not: () => q,
        limit: (n: number) => { lim = n; return q },
        gt: (_c: string, v: string) => { after = v; return q },
        eq: (c: string, v: any) => { f.push(`eq:${c}:${v}`); if (patch && c === "id") ids = [v]; return q },
        is: (c: string, v: any) => { f.push(`is:${c}:${v}`); return q },
        in: (_c: string, v: string[]) => { ids = v; return q },
        update: (p: any) => { patch = p; return q },
        then: (res: (v: unknown) => unknown) => {
          if (patch) { updates.push({ id: ids[0], patch }); return res({ error: null }) }
          if (table === "posting_matches") {
            matchFilters.push(f)
            const err = o.failMatches?.(ids, ++matchCalls)
            if (err) return res({ data: null, error: err })
            return res({ data: ids.filter((i) => passing.includes(i)).map((posting_id) => ({ posting_id })), error: null })
          }
          if (table === "postings" && ids.length) return res({ data: ids.map((id) => ({ id, raw: { id: "listed", name: "Inspector" } })), error: null })
          const err = o.failPostings?.(++postingCalls)
          if (err) return res({ data: null, error: err })
          const rows = [...postings].sort((a, b) => a.id.localeCompare(b.id)).filter((p) => after === null || p.id > after!).slice(0, lim)
          return res({ data: rows, error: null })
        },
      }
      return q
    },
  }
  return { sb: sb as any, updates, matchFilters }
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

const closes = (s: any) => s.withText + s.empty + s.gone + s.errors.filter((e: any) => !e.id.startsWith("batch:")).length + s.deferred === s.picked
const fast = { retryPauseMs: 1 }

;(async () => {
  // One batch: the outcomes per posting.
  const a = fakeSb()
  const s = await fillSmartRecruitersDetails(a.sb, { concurrency: 2, ...fast })
  const by = new Map(a.updates.map((u) => [u.id, u.patch]))
  ok("match filter: rules passed and undecided", a.matchFilters.every((f) => f.includes("eq:rule_failures:{}") && f.includes("is:action:null")))
  ok("only rule-passing, undecided postings are taken", s.eligible === 4 && s.picked === 4 && !by.has("p-failed-rules") && !by.has("p-decided"))
  ok("description stored in raw, list fields kept, stamped", by.get("p-ok")?.raw?.description === t && by.get("p-ok")?.raw?.name === "Inspector" && !!by.get("p-ok")?.detail_fetched_at)
  ok("ad with no text: stamped, raw untouched", s.empty === 1 && by.has("p-empty") && by.get("p-empty").raw === undefined && !!by.get("p-empty").detail_fetched_at)
  ok("404: stamped as gone, raw untouched", s.gone === 1 && by.get("p-gone")?.raw === undefined && !!by.get("p-gone")?.detail_fetched_at)
  ok("other failure: not stamped, so retried next run", !by.has("p-err") && s.errors.length === 1 && s.errors[0].id === "p-err")
  ok("counts close; every candidate read, nothing more", closes(s) && s.more === false)

  // Batches of 2: same outcomes, read by id in three batches.
  const b = fakeSb()
  const sb2 = await fillSmartRecruitersDetails(b.sb, { batchSize: 2, ...fast })
  ok("batches of 2: same postings taken, 3 batches", sb2.picked === 4 && sb2.withText === 1 && sb2.batches === 3 && sb2.more === false)

  // A statement timeout on the matches lookup is retried, and the batch goes on.
  const c = fakeSb({ failMatches: (_ids, call) => (call === 1 ? timeout : null) })
  const sc = await fillSmartRecruitersDetails(c.sb, fast)
  ok("timeout retried: batch processed, no error", sc.picked === 4 && sc.errors.length === 1 && sc.errors[0].id === "p-err")

  // A batch whose lookup times out past its retries is skipped; the other batches still run.
  const d = fakeSb({ failMatches: (ids) => (ids.includes("p-ok") ? timeout : null) })
  const sd = await fillSmartRecruitersDetails(d.sb, { batchSize: 2, ...fast })
  const skipped = sd.errors.find((e) => e.id.startsWith("batch:"))
  ok("failed batch skipped, named, and labelled by query", !!skipped && skipped.error.startsWith("srDetails: posting_matches lookup: canceling statement"))
  // Batches: [p-decided, p-empty] [p-err, p-failed-rules] [p-gone, p-ok]; the last is skipped whole.
  ok("failed batch: its postings untouched; the rest processed", !d.updates.some((u) => u.id === "p-ok" || u.id === "p-gone")
    && sd.empty === 1 && sd.gone === 0 && sd.errors.some((x) => x.id === "p-err") && closes(sd))

  // A postings read that keeps timing out stops the run, and says postings are left.
  const e = fakeSb({ failPostings: (call) => (call >= 2 ? timeout : null) })
  const se = await fillSmartRecruitersDetails(e.sb, { batchSize: 2, ...fast })
  ok("postings read failing: run stops with more = true and a labelled error", se.more === true && se.batches === 1
    && se.errors.some((x) => x.id.startsWith("batch:") && x.error.startsWith("srDetails: postings select:")))

  // Deadline already passed: nothing read, nothing fetched, more left.
  const f = fakeSb()
  const past = await fillSmartRecruitersDetails(f.sb, { deadline: Date.now() - 1, ...fast })
  ok("deadline passed: nothing fetched, more = true", past.picked === 0 && past.withText === 0 && past.more === true && f.updates.length === 0)

  // Limit: stops taking once reached, and says more are left.
  const g = fakeSb()
  const sg = await fillSmartRecruitersDetails(g.sb, { batchSize: 2, limit: 1, ...fast })
  ok("limit 1: one posting taken, more = true", sg.picked === 1 && sg.more === true)

  globalThis.fetch = realFetch
  console.log(failures ? `\n${failures} failure(s)` : "\nall passed")
  if (failures) process.exit(1)
})()
