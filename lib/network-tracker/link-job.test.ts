// Run: npx tsx lib/network-tracker/link-job.test.ts
//
// The JobFit bar's Networking stop: which names link by themselves, which ask,
// and that nothing is written until the answer is clear.

import { linkJobToCompany, matchCompanyName } from "./link-job"

let failures = 0
function check(label: string, got: unknown, want: unknown) {
  const a = JSON.stringify(got), b = JSON.stringify(want)
  if (a === b) console.log(`  ok    ${label}`)
  else { failures++; console.error(`  FAIL  ${label}\n        got  ${a}\n        want ${b}`) }
}

type Row = Record<string, any>
const ME = "me"
const COACH = { created_by_role: "coach" as const, created_by_id: "coach-1" }

/** Applies the filters for real, so a query that forgets the owner finds the wrong row. */
function fake(tables: Record<string, Row[]>, failTable?: string) {
  const writes: { table: string; op: string; payload: Row }[] = []
  const from = (table: string) => {
    const tests: ((r: Row) => boolean)[] = []
    let op = "select", payload: Row = {}
    const run = () => {
      if (failTable === table) return { rows: [] as Row[], error: { message: "down" } }
      if (op === "insert") {
        const made = { id: `new-${tables[table].length + 1}`, aliases: [], ...payload }
        tables[table].push(made); writes.push({ table, op, payload })
        return { rows: [made], error: null }
      }
      const rows = tables[table].filter((r) => tests.every((t) => t(r)))
      if (op === "update") { rows.forEach((r) => Object.assign(r, payload)); writes.push({ table, op, payload }) }
      return { rows, error: null }
    }
    const one = async () => { const { rows, error } = run(); return { data: rows[0] ?? null, error } }
    const api: any = {
      select: () => api,
      insert: (p: Row) => { op = "insert"; payload = p; return api },
      update: (p: Row) => { op = "update"; payload = p; return api },
      eq: (c: string, v: unknown) => { tests.push((r) => r[c] === v); return api },
      ilike: (c: string, v: string) => { const s = v.replace(/\\(.)/g, "$1").toLowerCase(); tests.push((r) => String(r[c]).toLowerCase() === s); return api },
      maybeSingle: one,
      single: one,
      then: (ok: any, no: any) => Promise.resolve().then(() => { const { rows, error } = run(); return { data: error ? null : rows, error } }).then(ok, no),
    }
    return api
  }
  return { client: { from } as any, writes, tables }
}

const board = (over: Row = {}, companies: Row[] = []) => ({
  signal_applications: [{ id: "app-1", profile_id: ME, job_title: "Analyst", company_name: "Globex Corp", company_id: null, ...over }],
  network_companies: companies.map((c) => ({ client_profile_id: ME, aliases: [], ...c })),
})
const run = (db: ReturnType<typeof fake>, over: Row = {}) =>
  linkJobToCompany(db.client, ME, { applicationId: "app-1", canWrite: true, createdBy: COACH, ...over })

async function main() {
  console.log("\nmatching a name")
  const cos = [{ id: "c1", name: "Globex" }, { id: "c2", name: "Initech", aliases: ["Initech Software"] }]
  check("same name, any case, links", matchCompanyName(" GLOBEX ", cos), { kind: "match", company: { id: "c1", name: "Globex" } })
  check("a saved alias links", matchCompanyName("initech software", cos), { kind: "match", company: { id: "c2", name: "Initech" } })
  check("a look-alike asks", matchCompanyName("Globex Corp", cos), { kind: "ask", suggestions: [{ id: "c1", name: "Globex" }] })
  check("nothing like it is new", matchCompanyName("Umbrella Health", cos), { kind: "new" })

  console.log("\nlinking a job")
  {
    const db = fake(board({ company_id: "c9" }, [{ id: "c9", name: "Acme" }]))
    check("already linked returns that company", await run(db), { ok: true, value: { state: "linked", company: { id: "c9", name: "Acme" }, created: false, jobTitle: "Analyst" } })
    check("...and writes nothing", db.writes.length, 0)
    check("...even for a view-only coach", (await run(db, { canWrite: false })).ok, true)
  }
  {
    const db = fake(board({}, []))
    const out = await run(db)
    check("a new company is created and linked", [out.ok && out.value.state, out.ok && (out.value as any).created], ["linked", true])
    check("...on this board, crediting who did it", db.tables.network_companies[0].client_profile_id + "/" + db.tables.network_companies[0].created_by_role, "me/coach")
    check("...and the job points at it", db.tables.signal_applications[0].company_id, db.tables.network_companies[0].id)
    await run(db)
    check("...and opening it again adds nothing", db.tables.network_companies.length, 1)
  }
  {
    const db = fake(board({}, [{ id: "c1", name: "Globex" }]))
    check("a look-alike asks", await run(db), { ok: true, value: { state: "choose", name: "Globex Corp", suggestions: [{ id: "c1", name: "Globex" }], jobTitle: "Analyst" } })
    check("...and writes nothing", db.writes.length, 0)
    check("an answer that is not on the board is no answer", ((await run(db, { choice: "someone-elses" })) as any).value.state, "choose")
    const out = await run(db, { choice: "c1" })
    check("Match links to that company", out.ok && (out.value as any).company, { id: "c1", name: "Globex" })
    check("...and remembers the job's spelling", db.tables.network_companies[0].aliases, ["Globex Corp"])
    db.tables.signal_applications.push({ id: "app-2", profile_id: ME, job_title: null, company_name: "globex corp", company_id: null })
    check("...so the next job there does not ask", ((await run(db, { applicationId: "app-2" })) as any).value.state, "linked")
  }
  {
    const db = fake(board({}, [{ id: "c1", name: "Globex" }]))
    await run(db, { choice: "create" })
    check("Create new adds the job's company", db.tables.network_companies.map((c) => c.name), ["Globex", "Globex Corp"])
  }
  {
    const db = fake(board({}, [{ id: "c1", name: "Globex Corp", client_profile_id: "someone-else" }]))
    const out = await run(db)
    check("another client's company is never used", out.ok && (out.value as any).company.id !== "c1", true)
  }

  console.log("\nrefusals")
  {
    const db = fake(board({ company_name: null }))
    check("no company name says so", ((await run(db)) as any).value.state, "no_company")
  }
  {
    const db = fake(board())
    check("a view-only coach cannot link", ((await run(db, { canWrite: false })) as any).status, 403)
    check("...and nothing is written", db.writes.length, 0)
  }
  {
    const db = fake(board({ profile_id: "someone-else" }))
    check("someone else's job is refused", ((await run(db)) as any).status, 403)
    check("a missing job is a 404", ((await run(db, { applicationId: "nope" })) as any).status, 404)
  }
  {
    const db = fake(board(), "network_companies")
    check("a failed board read is an error, not an empty board", ((await run(db)) as any).status, 500)
    check("...and nothing is created", db.writes.length, 0)
  }
}

main().then(() => {
  console.log(failures === 0 ? "\nall link-job assertions passed\n" : `\n${failures} FAILED\n`)
  process.exit(failures === 0 ? 0 : 1)
})
