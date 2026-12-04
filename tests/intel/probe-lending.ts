#!/usr/bin/env tsx
// tests/intel/probe-lending.ts
//
// READ-ONLY. Does the role list need a lending / retail banking tag? Counts
// client target roles and saved jobs (intel_job_evidence) that mention
// lending, loan(s), retail banking or commercial banking. For saved jobs it
// counts title matches and description matches separately, and description
// matches again without "student loan" (a benefits line, not the job).
// Prints role names and job titles only, no client names.
//
//   NODE_OPTIONS=--use-system-ca npx tsx tests/intel/probe-lending.ts --target prod

import { all } from "../../lib/intel/plan"
import { connect } from "./cli"

const RE = /\b(lending|loans?|retail banking|commercial banking)\b/i
const RE_NOT_STUDENT = /\b(lending|(?<!student )loans?|retail banking|commercial banking)\b/i

async function main() {
  const { db, target } = connect()
  console.log(`[intel lending probe] target=${target}, read-only`)

  // client target roles
  const profiles = await all<{ id: string; target_roles: string | null }>(db, "client_profiles", "id, target_roles")
  const { data: crit, error } = await db.from("client_match_criteria").select("client_profile_id, target_roles").limit(5000)
  if (error) throw new Error(error.message)
  const hits = new Map<string, Set<string>>()
  const add = (who: string, text: string) => { if (RE.test(text)) { const s = hits.get(text.trim().toLowerCase()) ?? new Set(); s.add(who); hits.set(text.trim().toLowerCase(), s) } }
  for (const p of profiles) for (const r of (p.target_roles ?? "").split(/[,;\n|]+/)) add(p.id, r)
  for (const c of crit ?? []) for (const r of (c.target_roles ?? []) as string[]) add(c.client_profile_id, r)
  const clients = new Set([...hits.values()].flatMap((s) => [...s]))
  console.log(`\nCLIENT TARGET ROLES: ${hits.size} entries from ${clients.size} clients`)
  for (const [r, s] of hits) console.log(`  ${s.size}  ${r}`)

  // saved jobs
  const ev = await all<{ id: string; signal_application_id: string | null; job_title: string | null; company_name: string | null }>(db, "intel_job_evidence", "id, signal_application_id, job_title, company_name")
  const titleHits = ev.filter((e) => RE.test(e.job_title ?? ""))
  const apps = await all<{ id: string; jobfit_run_id: string | null }>(db, "signal_applications", "id, jobfit_run_id")
  const runOf = new Map(apps.map((a) => [a.id, a.jobfit_run_id]))
  const runIds = [...new Set(ev.map((e) => (e.signal_application_id ? runOf.get(e.signal_application_id) : null)).filter((x): x is string => !!x))]
  const desc = new Map<string, string>()
  for (let i = 0; i < runIds.length; i += 100) {
    const { data, error: e } = await db.from("jobfit_runs").select("id, job_description").in("id", runIds.slice(i, i + 100))
    if (e) throw new Error(e.message)
    for (const r of data ?? []) if (r.job_description) desc.set(r.id, r.job_description)
  }
  const d = (e: (typeof ev)[number]) => desc.get((e.signal_application_id && runOf.get(e.signal_application_id)) || "") ?? ""
  const descHits = ev.filter((e) => RE.test(d(e)))
  const descHitsNoStudent = ev.filter((e) => RE_NOT_STUDENT.test(d(e)))
  const either = ev.filter((e) => RE.test(e.job_title ?? "") || RE_NOT_STUDENT.test(d(e)))

  console.log(`\nSAVED JOBS: ${ev.length} (${ev.filter((e) => d(e)).length} with a description from their named JobFit run)`)
  console.log(`  title mentions it: ${titleHits.length}`)
  console.log(`  description mentions it: ${descHits.length}; without counting "student loan": ${descHitsNoStudent.length}`)
  console.log(`  title or description (without "student loan"): ${either.length}`)
  console.log(`\n  titles that mention it:`)
  for (const e of titleHits) console.log(`    ${e.job_title} at ${e.company_name ?? "?"}`)
}

main().catch((e) => { console.error(e); process.exit(1) })
