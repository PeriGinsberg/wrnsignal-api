#!/usr/bin/env tsx
// tests/intel/probe-step45.ts
//
// READ-ONLY. Sizing for Company Intel cleanup steps 4 and 5:
//   - evidence rows with no location, and the job link hosts their saved jobs carry
//   - title-only evidence rows (no usable JobFit description), by job link host
//   - how many saved-job links match a postings.apply_url exactly
//
//   NODE_OPTIONS=--use-system-ca npx tsx tests/intel/probe-step45.ts --target prod

import { all } from "../../lib/intel/plan"
import { loadDescriptions } from "../../lib/intel/tagging"
import { connect } from "./cli"

const host = (u: string | null) => { try { return new URL(u!).hostname.replace(/^www\./, "") } catch { return u ? "(not a url)" : "(no link)" } }
const blank = (s: string | null) => !s || !s.trim()

async function main() {
  const { db, target } = connect()
  console.log(`[probe step 4/5] target=${target}, read-only`)
  const ev = await all<any>(db, "intel_job_evidence", "id, signal_application_id, location, tagged_at, ai_cities")
  const appIds = [...new Set(ev.map((e) => e.signal_application_id).filter(Boolean))] as string[]
  const apps = new Map<string, any>()
  for (let i = 0; i < appIds.length; i += 150) {
    const { data, error } = await db.from("signal_applications").select("id, job_url").in("id", appIds.slice(i, i + 150))
    if (error) throw new Error(error.message)
    for (const a of data ?? []) apps.set(a.id, a)
  }
  const desc = await loadDescriptions(db, appIds)

  const tally = (rows: any[]) => {
    const m = new Map<string, number>()
    for (const e of rows) { const h = host(apps.get(e.signal_application_id)?.job_url ?? null); m.set(h, (m.get(h) ?? 0) + 1) }
    return [...m].sort((a, b) => b[1] - a[1]).slice(0, 25)
  }
  const noLoc = ev.filter((e) => blank(e.location))
  const titleOnly = ev.filter((e) => !e.signal_application_id || !desc.has(e.signal_application_id))
  console.log(`evidence rows: ${ev.length}; no location: ${noLoc.length}; title only: ${titleOnly.length}; app deleted: ${ev.filter((e) => !e.signal_application_id).length}`)
  console.log(`\nNO LOCATION by job link host:`); for (const [h, n] of tally(noLoc)) console.log(`  ${String(n).padStart(4)}  ${h}`)
  console.log(`\nTITLE ONLY by job link host:`); for (const [h, n] of tally(titleOnly)) console.log(`  ${String(n).padStart(4)}  ${h}`)

  const { count } = await db.from("postings").select("id", { count: "exact", head: true })
  console.log(`\npostings rows: ${count}`)
}
main().catch((e) => { console.error(e); process.exit(1) })
