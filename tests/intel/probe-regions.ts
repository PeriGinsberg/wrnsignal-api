// tests/intel/probe-regions.ts
// READ-ONLY. What the region filter has to read: how saved jobs' Claude cities
// and saved locations are written, and how many have neither.
//   NODE_OPTIONS=--use-system-ca npx tsx tests/intel/probe-regions.ts --target prod
import { all } from "../../lib/intel/plan"
import { connect } from "./cli"
const tally = (xs: string[]) => [...xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1])
async function main() {
  const { db } = connect()
  const ev = await all<{ ai_cities: string[] | null; location: string | null; work_mode: string | null }>(db, "intel_job_evidence", "id, ai_cities, location, work_mode")
  const cityTail = tally(ev.flatMap((e) => e.ai_cities ?? []).map((c) => c.split(",").pop()!.trim()))
  console.log("ai_cities endings:", cityTail.slice(0, 70).map(([k, n]) => `${k} ${n}`).join(", "))
  const locOnly = ev.filter((e) => !(e.ai_cities ?? []).length && (e.location ?? "").trim())
  console.log(`\nlocation but no Claude city: ${locOnly.length}`)
  for (const [k, n] of tally(locOnly.map((e) => e.location!.trim())).slice(0, 80)) console.log(`  ${n}  ${k}`)
  console.log(`\nneither: ${ev.filter((e) => !(e.ai_cities ?? []).length && !(e.location ?? "").trim()).length}, of which remote: ${ev.filter((e) => !(e.ai_cities ?? []).length && !(e.location ?? "").trim() && e.work_mode === "remote").length}`)
}
main()
