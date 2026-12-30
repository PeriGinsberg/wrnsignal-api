#!/usr/bin/env tsx
// Run: npx tsx lib/network-tracker/networking-only.test.ts
//
// Moving a job to Networking only links its company by link-job's rules, once,
// and never fails the status change that called it.
import { linkIfNetworkingOnly } from "./networking-only"

let pass = 0
let fail = 0
function check(label: string, got: unknown, want: unknown) {
  if (JSON.stringify(got) === JSON.stringify(want)) pass++
  else { fail++; console.log(`FAIL ${label}\n  got:  ${JSON.stringify(got)}\n  want: ${JSON.stringify(want)}`) }
}

type Row = Record<string, any>
function fake(app: Row, companies: Row[]) {
  const tables: Record<string, Row[]> = { signal_applications: [app], network_companies: companies }
  let reads = 0
  const from = (table: string) => {
    reads++
    const tests: ((r: Row) => boolean)[] = []
    let op = "select", payload: Row = {}
    const run = () => {
      if (op === "insert") { const made = { id: "new-co", aliases: [], ...payload }; tables[table].push(made); return [made] }
      const rows = tables[table].filter((r) => tests.every((t) => t(r)))
      if (op === "update") rows.forEach((r) => Object.assign(r, payload))
      return rows
    }
    const one = async () => ({ data: run()[0] ?? null, error: null })
    const api: any = {
      select: () => api,
      insert: (p: Row) => { op = "insert"; payload = p; return api },
      update: (p: Row) => { op = "update"; payload = p; return api },
      eq: (c: string, v: unknown) => { tests.push((r) => r[c] === v); return api },
      ilike: (c: string, v: string) => { tests.push((r) => String(r[c]).toLowerCase() === v.toLowerCase()); return api },
      maybeSingle: one, single: one,
      then: (ok: any, no: any) => Promise.resolve({ data: run(), error: null }).then(ok, no),
    }
    return api
  }
  return { db: { from } as any, app, tables, reads: () => reads }
}
const ME = "client-1"
const job = (over: Row = {}) => ({ id: "a1", profile_id: ME, job_title: "Analyst", company_name: "Globex", company_id: null, ...over })
const go = (f: ReturnType<typeof fake>, fromStatus: string, toStatus: string) =>
  linkIfNetworkingOnly(f.db, { profileId: ME, applicationId: "a1", fromStatus, toStatus, createdBy: { created_by_role: "client", created_by_id: ME } })

async function main() {
  const co = { id: "c1", name: "globex", client_profile_id: ME, aliases: [] }

  const same = fake(job(), [{ ...co }])
  check("same name links", (await go(same, "saved", "networking_only"))?.state, "linked")
  check("the job carries the company", same.app.company_id, "c1")

  const none = fake(job(), [])
  await go(none, "saved", "networking_only")
  check("a new company is created and linked", none.app.company_id, "new-co")

  const like = fake(job({ company_name: "Globex Corp" }), [{ ...co, name: "Globex" }])
  check("a look-alike asks", (await go(like, "saved", "networking_only"))?.state, "choose")
  check("and links nothing", [like.app.company_id, like.tables.network_companies.length], [null, 1])

  for (const [a, b] of [["saved", "applied"], ["networking_only", "applied"], ["networking_only", "networking_only"]]) {
    const f = fake(job(), [{ ...co }])
    check(`${a} to ${b} does nothing`, [await go(f, a, b), f.reads()], [null, 0])
  }

  const warn = console.warn
  console.warn = () => {}
  const broken = { from: () => { throw new Error("down") } } as any
  check("a failure is swallowed", await linkIfNetworkingOnly(broken, { profileId: ME, applicationId: "a1", fromStatus: "saved", toStatus: "networking_only", createdBy: { created_by_role: "client", created_by_id: ME } }), null)
  console.warn = warn

  console.log(`${pass} passed, ${fail} failed`)
  if (fail) process.exit(1)
}
main()
