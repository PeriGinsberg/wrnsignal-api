// tests/intel/tag-summary.ts
// READ-ONLY. Counts of the Claude tags on saved jobs and companies.
//   NODE_OPTIONS=--use-system-ca npx tsx tests/intel/tag-summary.ts --target prod

import { connect } from "./cli"
import { all } from "../../lib/intel/plan"
const { db } = connect()
const tally = (xs: string[]) => [...xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1])
async function main() {
  const ev = await all<{ role_tag: string; work_mode: string; ai_cities: string[] }>(db, "intel_job_evidence", "id, role_tag, work_mode, ai_cities")
  const co = await all<{ industry_tags: string[] }>(db, "intel_companies", "id, industry_tags")
  console.log(`jobs ${ev.length}`); for (const [k, n] of tally(ev.map((e) => e.role_tag))) console.log(`${String(n).padStart(5)}  ${k}`)
  console.log("work mode:", tally(ev.map((e) => e.work_mode)).map(([k, n]) => `${k} ${n}`).join(", "))
  console.log("cities: none", ev.filter((e) => !e.ai_cities?.length).length, "| one", ev.filter((e) => e.ai_cities?.length === 1).length, "| several", ev.filter((e) => (e.ai_cities?.length ?? 0) > 1).length)
  console.log(`companies ${co.length}: no tag ${co.filter((c) => !c.industry_tags.length).length}, one ${co.filter((c) => c.industry_tags.length === 1).length}, two ${co.filter((c) => c.industry_tags.length === 2).length}, more ${co.filter((c) => c.industry_tags.length > 2).length}`)
  for (const [k, n] of tally(co.flatMap((c) => c.industry_tags))) console.log(`${String(n).padStart(5)}  ${k}`)
}
main()
