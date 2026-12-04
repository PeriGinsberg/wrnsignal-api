// Run: npx tsx lib/intel/location.test.ts
//
// The evidence location rule (lib/intel/location.ts) on made-up rows.

import { orderRuns, pickLocation, type RunLoc } from "./location"

let failures = 0
function ok(label: string, cond: boolean, detail?: unknown) {
  if (!cond) { failures++; console.error(`  FAIL  ${label}`, detail ?? "") }
  else console.log(`  ok    ${label}`)
}

const run = (id: string, created_at: string, city: string | null, mode: string | null = null, application_id: string | null = "a1"): RunLoc =>
  ({ id, application_id, created_at, city, mode })
const pick = (saved: string | null, runs: RunLoc[] = [], postings: (string | null)[] = []) => pickLocation({ saved, runs, postings })

console.log("\nOrder of sources")
ok("the saved job's own location wins", pick(" Miami ", [run("r1", "2026-01-01", "Chicago")], ["Boston, MA"]) === "Miami")
ok("then the JobFit city", pick("", [run("r1", "2026-01-01", "Chicago")], ["Boston, MA"]) === "Chicago")
ok("then the job queue posting", pick(null, [run("r1", "2026-01-01", null, "remote")], ["Boston, MA"]) === "Boston, MA")
ok("then Remote", pick(null, [run("r1", "2026-01-01", null, "remote")], []) === "Remote")
ok("nothing known: no location", pick(null, [], []) === null)

console.log("\nWhat is not a place")
ok("placeholder words are blank", pick("unclear", [run("r1", "2026-01-01", "null")], []) === null)
ok("a count of locations is not a place", pick(null, [], ["2 Locations", "Harrison, NY"]) === "Harrison, NY")
ok("Anywhere reads as Remote", pick(null, [], ["Anywhere"]) === "Remote")
ok("hybrid or on-site alone says nothing", pick(null, [run("r1", "2026-01-01", null, "hybrid")]) === null && pick(null, [run("r1", "2026-01-01", null, "in_person")]) === null)
ok("Remote comes from the first run with a known mode", pick(null, [run("r1", "2026-02-01", null, "unclear"), run("r2", "2026-01-01", null, "in_person"), run("r3", "2025-01-01", null, "remote")]) === null)

console.log("\nWhich run")
const runs = orderRuns([run("old", "2026-01-01", "Old City"), run("new", "2026-03-01", "New City"), run("named", "2025-01-01", "Named City"), run("new", "2026-03-01", "New City")], "named")
ok("the run jobfit_run_id names first, then newest, once each", runs.map((r) => r.id).join(",") === "named,new,old", runs.map((r) => r.id))
ok("its city wins", pickLocation({ saved: null, runs, postings: [] }) === "Named City")
ok("no named run: newest city", pickLocation({ saved: null, runs: orderRuns([run("old", "2026-01-01", "Old City"), run("new", "2026-03-01", "New City")], null), postings: [] }) === "New City")

console.log(failures ? `\n${failures} FAILED` : "\nall passed")
if (failures) process.exit(1)
