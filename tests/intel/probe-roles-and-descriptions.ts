#!/usr/bin/env tsx
// tests/intel/probe-roles-and-descriptions.ts
//
// READ-ONLY. Inputs for the master role list and the Claude tagging estimate.
//
// 1. Every target role clients typed in SIGNAL, from client_profiles.target_roles
//    (comma or line separated text), client_match_criteria.target_roles and
//    campaign_briefs primary/secondary roles. Printed lowercased and trimmed,
//    with how many clients use each. Role names only, no client names.
// 2. For each saved job behind intel_job_evidence: is a full description
//    available (jobfit_runs.job_description by jobfit_run_id or application_id,
//    else the linked job queue posting raw description/content), and how long.
// 3. Company count, for the industry pass.
//
//   NODE_OPTIONS=--use-system-ca npx tsx tests/intel/probe-roles-and-descriptions.ts --target prod

import { all } from "../../lib/intel/plan"
import { connect } from "./cli"

const CHUNK = 100

async function main() {
  const { db, target } = connect()
  console.log(`[intel roles+descriptions] target=${target}, read-only`)

  // ── 1. roles ────────────────────────────────────────────────────────────────
  const clientsByRole = new Map<string, Set<string>>()
  const add = (who: string, role: unknown) => {
    const r = String(role ?? "").replace(/\s+/g, " ").trim().toLowerCase()
    if (!r || r.length > 120) return
    const s = clientsByRole.get(r) ?? new Set<string>()
    s.add(who); clientsByRole.set(r, s)
  }
  const split = (t: string | null) => (t ?? "").replace(/(primary|secondary) roles?:/gi, ",").split(/[,;\n|]+/)

  const profiles = await all<{ id: string; target_roles: string | null }>(db, "client_profiles", "id, target_roles")
  for (const p of profiles) for (const r of split(p.target_roles)) add(p.id, r)
  // client_match_criteria is keyed by client_profile_id (no id column), and is one row per client
  const { data: critData, error: critErr } = await db.from("client_match_criteria").select("client_profile_id, target_roles").limit(5000)
  if (critErr) throw new Error(`client_match_criteria: ${critErr.message}`)
  const crit = (critData ?? []) as { client_profile_id: string; target_roles: string[] | null }[]
  for (const c of crit) for (const r of c.target_roles ?? []) add(c.client_profile_id, r)
  // campaign_briefs may not exist on every database (absent on prod 2026-12-04)
  type Brief = { id: string; client_profile_id: string; primary_roles: string[] | null; secondary_roles: string[] | null }
  const briefs = await all<Brief>(db, "campaign_briefs", "id, client_profile_id, primary_roles, secondary_roles")
    .catch((e: Error) => { console.log(`  (skipping campaign_briefs: ${e.message})`); return [] as Brief[] })
  for (const b of briefs) for (const r of [...(b.primary_roles ?? []), ...(b.secondary_roles ?? [])]) add(b.client_profile_id, r)

  const clients = new Set([...clientsByRole.values()].flatMap((s) => [...s]))
  const roles = [...clientsByRole].sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]))
  console.log(`\nROLES: ${roles.length} distinct, from ${clients.size} clients (profiles ${profiles.length}, criteria ${crit.length}, briefs ${briefs.length})`)
  for (const [r, s] of roles) console.log(`  ${String(s.size).padStart(3)}  ${r}`)

  // ── 2. descriptions ─────────────────────────────────────────────────────────
  const ev = await all<{ id: string; signal_application_id: string | null; company_id: string | null }>(db, "intel_job_evidence", "id, signal_application_id, company_id")
  const apps = await all<{ id: string; jobfit_run_id: string | null }>(db, "signal_applications", "id, jobfit_run_id")
  const appById = new Map(apps.map((a) => [a.id, a]))
  const appIds = [...new Set(ev.map((e) => e.signal_application_id).filter((x): x is string => !!x && appById.has(x)))]

  const lenByApp = new Map<string, { len: number; src: string }>()
  const keep = (app: string, text: string | null | undefined, src: string) => {
    const len = (text ?? "").trim().length
    if (len >= 200 && !lenByApp.has(app)) lenByApp.set(app, { len, src })
  }
  // jobfit run named on the app, then any run for the app
  const runIds = [...new Set(appIds.map((a) => appById.get(a)!.jobfit_run_id).filter((x): x is string => !!x))]
  const runApp = new Map(appIds.map((a) => [appById.get(a)!.jobfit_run_id, a]))
  for (let i = 0; i < runIds.length; i += CHUNK) {
    const { data, error } = await db.from("jobfit_runs").select("id, job_description").in("id", runIds.slice(i, i + CHUNK))
    if (error) throw new Error(`jobfit_runs by id: ${error.message}`)
    for (const r of data ?? []) keep(runApp.get(r.id)!, r.job_description, "jobfit run")
  }
  for (let i = 0; i < appIds.length; i += CHUNK) {
    const { data, error } = await db.from("jobfit_runs").select("application_id, job_description").in("application_id", appIds.slice(i, i + CHUNK)).order("created_at", { ascending: false })
    if (error) throw new Error(`jobfit_runs by app: ${error.message}`)
    for (const r of data ?? []) keep(r.application_id, r.job_description, "jobfit run")
  }
  // job queue posting
  const left = appIds.filter((a) => !lenByApp.has(a))
  for (let i = 0; i < left.length; i += CHUNK) {
    const { data: pm, error } = await db.from("posting_matches").select("signal_application_id, posting_id").in("signal_application_id", left.slice(i, i + CHUNK))
    if (error) throw new Error(`posting_matches: ${error.message}`)
    const pids = [...new Set((pm ?? []).map((m) => m.posting_id))]
    if (!pids.length) continue
    const { data: ps, error: e2 } = await db.from("postings").select("id, d:raw->>description, c:raw->>content").in("id", pids)
    if (e2) throw new Error(`postings: ${e2.message}`)
    const byId = new Map((ps ?? []).map((p) => [p.id, p]))
    for (const m of pm ?? []) { const p = byId.get(m.posting_id); keep(m.signal_application_id, p?.d || p?.c, "job queue posting") }
  }

  const lens = [...lenByApp.values()].map((v) => v.len).sort((a, b) => a - b)
  const q = (p: number) => lens[Math.min(lens.length - 1, Math.floor(p * lens.length))] ?? 0
  const bySrc = new Map<string, number>()
  for (const v of lenByApp.values()) bySrc.set(v.src, (bySrc.get(v.src) ?? 0) + 1)
  const evWith = ev.filter((e) => e.signal_application_id && lenByApp.has(e.signal_application_id)).length
  console.log(`\nDESCRIPTIONS`)
  console.log(`  evidence rows ${ev.length}, distinct saved jobs ${appIds.length}`)
  console.log(`  saved jobs with a description (200+ chars): ${lenByApp.size}  (${[...bySrc].map(([s, n]) => `${s} ${n}`).join(", ")})`)
  console.log(`  evidence rows covered: ${evWith} of ${ev.length}`)
  console.log(`  chars: median ${q(0.5)}, p90 ${q(0.9)}, max ${lens.at(-1) ?? 0}, total ${lens.reduce((n, l) => n + l, 0)}`)

  // ── 3. companies ────────────────────────────────────────────────────────────
  const companies = await all<{ id: string }>(db, "intel_companies", "id")
  console.log(`\nCOMPANIES: ${companies.length}`)
}

main().catch((e) => { console.error(e); process.exit(1) })
