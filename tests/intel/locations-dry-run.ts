#!/usr/bin/env tsx
// tests/intel/locations-dry-run.ts
//
// READ-ONLY. What migration 20261212_intel_job_evidence_location_fallbacks.sql
// will fill, by the rule in lib/intel/location.ts: for every evidence row with
// an empty location, the place it would get and which step gives it. Rows
// that already have a location are never changed.
//
// With --check (after running the migration): nothing should be left to fill,
// and every filled row should hold what the rule picks, which shows the SQL and
// the nightly sync agree. Rows that differ are printed (stored vs rule).
// Prints locations only, no client names.
//
//   NODE_OPTIONS=--use-system-ca npx tsx tests/intel/locations-dry-run.ts --target prod [--check]

import { all } from "../../lib/intel/plan"
import { loadLocationSources, pickLocationWithSource } from "../../lib/intel/location"
import { connect } from "./cli"

async function main() {
  const { db, target } = connect()
  const check = process.argv.includes("--check")
  console.log(`[intel locations] target=${target}, ${check ? "check" : "dry run"}, read-only`)

  const ev = await all<{ id: string; signal_application_id: string | null; location: string | null }>(db, "intel_job_evidence", "id, signal_application_id, location")
  const apps = await all<{ id: string; location: string | null; jobfit_run_id: string | null }>(db, "signal_applications", "id, location, jobfit_run_id")
  const appById = new Map(apps.map((a) => [a.id, a]))
  const blank = (v: string | null) => !(v ?? "").trim()
  const empty = ev.filter((e) => blank(e.location))
  const linked = empty.filter((e) => e.signal_application_id && appById.has(e.signal_application_id))
  const src = await loadLocationSources(db, linked.map((e) => appById.get(e.signal_application_id!)!))

  const by = new Map<string, { n: number; samples: Map<string, number> }>()
  let stays = empty.length - linked.length
  for (const e of linked) {
    const p = pickLocationWithSource(src.get(e.signal_application_id!)!)
    if (!p) { stays++; continue }
    const g = by.get(p.source) ?? { n: 0, samples: new Map() }
    g.n++; g.samples.set(p.location, (g.samples.get(p.location) ?? 0) + 1)
    by.set(p.source, g)
  }
  const fills = [...by.values()].reduce((n, g) => n + g.n, 0)

  console.log(`\nevidence rows: ${ev.length}`)
  console.log(`with a location now: ${ev.length - empty.length} (never changed)`)
  console.log(`empty now: ${empty.length}${empty.length - linked.length ? ` (${empty.length - linked.length} with no saved job left)` : ""}`)
  console.log(`\nempty rows the rule ${check ? "says should be" : "would"} fill: ${fills}`)
  for (const s of ["saved job", "jobfit city", "job queue posting", "remote"]) {
    const g = by.get(s)
    const top = g ? [...g.samples].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([l, n]) => `${l} ${n}`).join(" | ") : ""
    console.log(`  ${s.padEnd(18)} ${String(g?.n ?? 0).padStart(5)}   ${top}`)
  }
  console.log(`stay empty: ${stays}`)
  console.log(`with a location after: ${ev.length - empty.length + fills} of ${ev.length}`)

  if (check) {
    // After the migration: nothing left that the rule would fill, and every
    // filled row holds what the rule picks. A client who edited a saved job's
    // location after its evidence was taken shows up here too.
    const filled = ev.filter((e) => !blank(e.location) && e.signal_application_id && appById.has(e.signal_application_id))
    const want = await loadLocationSources(db, filled.map((e) => appById.get(e.signal_application_id!)!))
    const off = filled.filter((e) => (pickLocationWithSource(want.get(e.signal_application_id!)!)?.location ?? "") !== e.location!.trim())
    console.log(`\nstill fillable: ${fills}; filled rows that differ from the rule: ${off.length} of ${filled.length}`)
    for (const e of off.slice(0, 10)) {
      const p = pickLocationWithSource(want.get(e.signal_application_id!)!)
      console.log(`  stored "${e.location}" | rule "${p?.location ?? ""}" (${p?.source ?? "nothing"})`)
    }
    console.log(fills === 0 && off.length === 0 ? "OK, the SQL and the sync agree" : "Check the rows above")
    if (fills) process.exit(1)
  } else {
    console.log("\nNothing written. Run the migration in the SQL Editor, then this again with --check.")
  }
}

main().catch((e) => { console.error(e); process.exit(1) })
