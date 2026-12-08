#!/usr/bin/env tsx
// Adds jobs to the DEV test copy of a client (tests/dev-copy), each with a
// real JobFit run, the way a coach's "add job" does, but WITHOUT the coach
// job email or a coach recommendation row: the test copy must not get mail.
// The jobs are removed with the test copy (copy-client-from-prod.mjs remove).
// Credentials come from the environment; this file never reads a .env file.
//
//   node --use-system-ca --env-file=.env.local --env-file=.env.development.local \
//     node_modules/tsx/dist/cli.mjs tests/dev-copy/add-test-jobs.ts \
//     "<company>|<job title>|<path to posting text>" [...]

import { readFileSync } from "node:fs"
import { createClient } from "@supabase/supabase-js"
import { runJobFitForProfile } from "../../app/api/_lib/runJobFitForProfile"
import { isolatePosting } from "../../lib/jobs/isolatePosting"

const DEV_REF = "zydrqckpwidipwbhrfgd"
const CLIENT_EMAIL = "jasyn.test@dev.local"
const COACH = "peri+democoach@workforcereadynow.com"

function need(name: string): string {
  const v = process.env[name]
  if (!v) { console.error(`${name} is not set.`); process.exit(1) }
  return v
}
const url = need("SUPABASE_URL")
if (!url.includes(DEV_REF)) { console.error("Refusing: SUPABASE_URL is not dev."); process.exit(1) }
const db = createClient(url, need("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } })

async function main() {
  const jobs = process.argv.slice(2).map((a) => {
    const [company, title, path] = a.split("|")
    if (!company || !title || !path) throw new Error(`bad job argument: ${a}`)
    return { company, title, text: readFileSync(path, "utf8").trim() }
  })
  if (!jobs.length) throw new Error("no jobs given")

  const { data: client } = await db.from("client_profiles").select("id, name").eq("email", CLIENT_EMAIL).single()
  if (!client || !/\(TEST COPY\)$/.test(client.name)) throw new Error("test copy not found; run copy-client-from-prod.mjs first")
  const { data: coach } = await db.from("client_profiles").select("id").eq("email", COACH).single()
  const { data: persona } = await db.from("client_personas").select("id").eq("profile_id", client.id).order("created_at").limit(1).single()

  for (const job of jobs) {
    const { data: dup } = await db.from("signal_applications").select("id").eq("profile_id", client.id).eq("company_name", job.company).eq("job_title", job.title)
    if (dup?.length) { console.log(`skip (already added): ${job.company} | ${job.title} -> ${dup[0].id}`); continue }

    const isolation = isolatePosting(job.text)
    const r = await runJobFitForProfile({
      clientProfileId: client.id, personaId: persona?.id ?? null, jobText: isolation.text || job.text,
      jobTitle: job.title, companyName: job.company, supabase: db, preIsolated: isolation,
    })
    const result = {
      decision: r.decision, score: r.score, icon: r.icon, bullets: r.bullets, risk_flags: r.risk_flags,
      next_step: r.next_step, why_codes: r.why_codes, risk_codes: r.risk_codes, job_signals: r.job_signals,
      profile_signals: r.profile_signals, gate_triggered: r.gate_triggered, score_breakdown: r.score_breakdown,
      location_constraint: r.location_constraint, why: r.why, risk: r.risk, why_structured: r.why_structured,
      risk_structured: r.risk_structured, cover_letter_strategy: r.cover_letter_strategy,
      positioning_strategy: r.positioning_strategy,
    }
    const { data: run, error: runErr } = await db.from("jobfit_runs").insert({
      client_profile_id: client.id,
      fingerprint_hash: `test-copy-${Date.now()}`,
      fingerprint_code: `TEST-${Date.now().toString(36).toUpperCase()}`,
      verdict: String(r.decision || "unknown"),
      result_json: result,
      job_description: job.text,
      persona_id: persona?.id ?? null,
      sourced_by_coach_id: coach?.id ?? null,
    }).select("id").single()
    if (runErr) throw new Error(`jobfit_runs: ${runErr.message}`)
    const { data: app, error: appErr } = await db.from("signal_applications").insert({
      profile_id: client.id, company_name: job.company, job_title: job.title, persona_id: persona?.id ?? null,
      application_status: "saved", signal_decision: r.decision, signal_score: r.score,
      signal_run_at: new Date().toISOString(), jobfit_run_id: run!.id,
      added_by_role: "coach", added_by_profile_id: coach?.id ?? null,
    }).select("id").single()
    if (appErr) { await db.from("jobfit_runs").delete().eq("id", run!.id); throw new Error(`signal_applications: ${appErr.message}`) }
    console.log(`added: ${job.company} | ${job.title} -> ${r.decision} ${r.score} (application ${app!.id})`)
  }
}

main().catch((e) => { console.error(e); process.exit(1) })
