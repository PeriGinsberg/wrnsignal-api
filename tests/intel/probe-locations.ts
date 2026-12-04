#!/usr/bin/env tsx
// tests/intel/probe-locations.ts
//
// READ-ONLY. Why a company shows no locations on its Company Intel page: for
// every intel company whose name matches --name, its evidence rows with and
// without a location, and what the saved job behind each one holds now
// (location, application_location, job link host). No client names printed.
//
//   NODE_OPTIONS=--use-system-ca npx tsx tests/intel/probe-locations.ts --target dev --name jpmorgan

import { connect, arg } from "./cli"

async function main() {
  const { db, target } = connect()
  const name = (arg("--name") ?? "").trim()
  if (!name) throw new Error("Pass --name <part of the company name>")
  console.log(`[probe locations] target=${target}, name~"${name}", read-only`)

  const { data: cos, error } = await db.from("intel_companies").select("id, name, merged_into_id").ilike("name", `%${name}%`)
  if (error) throw new Error(error.message)
  for (const c of cos ?? []) {
    const { data: ev, error: e1 } = await db.from("intel_job_evidence").select("signal_application_id, job_title, location").eq("company_id", c.id)
    if (e1) throw new Error(e1.message)
    const rows = ev ?? []
    const ids = rows.map((r) => r.signal_application_id).filter(Boolean) as string[]
    const { data: apps, error: e2 } = ids.length
      ? await db.from("signal_applications").select("id, location, application_location, job_url").in("id", ids)
      : { data: [], error: null }
    if (e2) throw new Error(e2.message)
    const app = new Map((apps ?? []).map((a) => [a.id, a]))
    const blank = (v: unknown) => !String(v ?? "").trim()
    const host = (u: string | null) => { try { return new URL(u ?? "").hostname.replace(/^www\./, "") } catch { return "(no link)" } }
    console.log(`\n${c.name}${c.merged_into_id ? " (merged)" : ""}: ${rows.length} evidence rows, ${rows.filter((r) => !blank(r.location)).length} with a location`)
    console.log(`  saved jobs still there: ${apps?.length ?? 0}; with location: ${(apps ?? []).filter((a) => !blank(a.location)).length}; with application_location: ${(apps ?? []).filter((a) => !blank(a.application_location)).length}`)
    const hosts = new Map<string, number>()
    for (const a of apps ?? []) hosts.set(host(a.job_url), (hosts.get(host(a.job_url)) ?? 0) + 1)
    console.log(`  job link sites: ${[...hosts].sort((a, b) => b[1] - a[1]).map(([h, n]) => `${h} ${n}`).join(", ") || "none"}`)
    for (const r of rows.slice(0, 8)) {
      const a = r.signal_application_id ? app.get(r.signal_application_id) : undefined
      console.log(`  - ${r.job_title ?? "(no title)"} | evidence: ${r.location ?? "null"} | saved job: ${a ? `"${a.location ?? ""}" / app_loc "${a.application_location ?? ""}"` : "deleted"}`)
    }
  }
}

main().catch((e) => { console.error(e); process.exit(1) })
