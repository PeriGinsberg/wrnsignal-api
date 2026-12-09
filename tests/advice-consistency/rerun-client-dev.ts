#!/usr/bin/env tsx
// Reruns JobFit, Positioning and the cover letter for one job of a DEV test
// copy (tests/dev-copy/copy-client-from-prod.mjs), N times, and checks each
// run against the house rules: Why vs Risk, Positioning vs Why, results
// staying with their work, and the letter rules. JobFit runs in process the
// way a coach's "add job" does; Positioning and the letter go through the
// local dev server as the dev demo coach (signed in with an admin link that
// is exchanged on the spot, nothing is sent).
//
// DEV ONLY: refuses any SUPABASE_URL but dev's. Credentials come from the
// environment; this file never reads a .env file.
//
//   SMOKE_BASE_URL=http://localhost:3100 node --use-system-ca \
//     --env-file=.env.local --env-file=.env.development.local \
//     node_modules/tsx/dist/cli.mjs tests/advice-consistency/rerun-client-dev.ts \
//     --email demo.test@dev.local --company "Warren Wilson" --runs 3 [--out out.json]

import { writeFileSync } from "node:fs"
import { createClient } from "@supabase/supabase-js"
import { runJobFitForProfile } from "../../app/api/_lib/runJobFitForProfile"
import { findUnsupportedClaims, findRiskClaims, riskLackText, droppedAdvisedContent } from "../../app/api/_lib/factCheck"
import { findLetterRuleViolations, addedQualifiers } from "../../lib/coverletter/letterRules"

const DEV_REF = "zydrqckpwidipwbhrfgd"
const BASE = process.env.SMOKE_BASE_URL || "http://localhost:3000"
const COACH = "peri+democoach@workforcereadynow.com"

const arg = (name: string, dflt = "") => {
  const i = process.argv.indexOf(name)
  return i > 0 ? process.argv[i + 1] : dflt
}
const EMAIL = arg("--email")
const COMPANY = arg("--company")
const RUNS = Number(arg("--runs", "1"))
const OUT = arg("--out")
if (!/@dev\.local$/.test(EMAIL) || !COMPANY) {
  console.error("usage: --email <test copy>@dev.local --company <name> [--runs N] [--out file]")
  process.exit(1)
}

function need(name: string): string {
  const v = process.env[name]
  if (!v) { console.error(`${name} is not set.`); process.exit(1) }
  return v
}
const url = need("SUPABASE_URL")
if (!url.includes(DEV_REF)) { console.error("Refusing: SUPABASE_URL is not dev."); process.exit(1) }
const db = createClient(url, need("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } })
const anon = createClient(url, need("NEXT_PUBLIC_SUPABASE_ANON_KEY"), { auth: { persistSession: false } })

async function tokenFor(email: string): Promise<string> {
  const { data, error } = await db.auth.admin.generateLink({ type: "magiclink", email })
  if (error || !data?.properties?.hashed_token) throw new Error(`link: ${error?.message}`)
  const { data: s, error: e2 } = await anon.auth.verifyOtp({ type: "magiclink", token_hash: data.properties.hashed_token })
  if (e2 || !s.session) throw new Error(`verify: ${e2?.message}`)
  return s.session.access_token
}

async function post(token: string, path: string, body: Record<string, unknown>) {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  const j = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${path} ${res.status} ${JSON.stringify(j).slice(0, 300)}`)
  return j
}

async function main() {
  const { data: client } = await db.from("client_profiles").select("id, name, profile_text, resume_text").eq("email", EMAIL).single()
  if (!client || !/\(TEST COPY\)$/.test(client.name)) throw new Error("test copy not found")
  const { data: apps } = await db.from("signal_applications").select("id, company_name, job_title, jobfit_run_id").eq("profile_id", client.id)
  const app = (apps ?? []).find((a) => a.company_name.toLowerCase().includes(COMPANY.toLowerCase()))
  if (!app) throw new Error(`no application for ${COMPANY}`)
  const { data: seed } = await db.from("jobfit_runs").select("job_description, persona_id").eq("id", app.jobfit_run_id).single()
  const jobText = String(seed!.job_description)
  const { data: coach } = await db.from("client_profiles").select("id").eq("email", COACH).single()
  const token = await tokenFor(COACH)
  const profile = `${client.profile_text ?? ""}\n${client.resume_text ?? ""}`
  const results: any[] = []

  for (let n = 1; n <= RUNS; n++) {
    console.log(`\n################ run ${n}: ${app.company_name} | ${app.job_title}`)
    const r: any = await runJobFitForProfile({
      clientProfileId: client.id, personaId: seed!.persona_id ?? null, jobText,
      jobTitle: app.job_title, companyName: app.company_name, supabase: db,
    })
    const result = {
      decision: r.decision, score: r.score, icon: r.icon, bullets: r.bullets, risk_flags: r.risk_flags,
      next_step: r.next_step, why_codes: r.why_codes, risk_codes: r.risk_codes, job_signals: r.job_signals,
      profile_signals: r.profile_signals, gate_triggered: r.gate_triggered, score_breakdown: r.score_breakdown,
      location_constraint: r.location_constraint, why: r.why, risk: r.risk, why_structured: r.why_structured,
      risk_structured: r.risk_structured, cover_letter_strategy: r.cover_letter_strategy,
      positioning_strategy: r.positioning_strategy,
    }
    const { data: run, error } = await db.from("jobfit_runs").insert({
      client_profile_id: client.id, fingerprint_hash: `rerun-${Date.now()}`, fingerprint_code: `RERUN-${Date.now().toString(36).toUpperCase()}`,
      verdict: String(r.decision || "unknown"), result_json: result, job_description: jobText,
      persona_id: seed!.persona_id ?? null, sourced_by_coach_id: coach?.id ?? null, application_id: app.id,
    }).select("id").single()
    if (error) throw new Error(`jobfit_runs: ${error.message}`)
    await db.from("signal_applications").update({ jobfit_run_id: run!.id, signal_decision: r.decision, signal_score: r.score }).eq("id", app.id)
    // Fresh Positioning and letter each run.
    await db.from("positioning_runs").delete().eq("client_profile_id", client.id)
    await db.from("coverletter_runs").delete().eq("client_profile_id", client.id)

    const pos = await post(token, `/api/positioning?client_profile_id=${client.id}`, { application_id: app.id })
    const cl = await post(token, `/api/coverletter?client_profile_id=${client.id}`, { application_id: app.id })

    const why: any[] = r.why_structured ?? []
    const risks: any[] = r.risk_structured ?? []
    const whyTexts = why.map((w) => [w.keyword, w.lead, w.action].join(" "))
    const checks = {
      whyClaimsRisk: why.map((w, i) => ({ why: i + 1, claims: findRiskClaims(`${w.lead} ${w.action}`, risks.map(riskLackText), profile).map((v) => v.claim) })).filter((x) => x.claims.length),
      positioningDropsWhy: (pos.resume_bullet_edits ?? []).map((e: any) => droppedAdvisedContent(e.before, e.after, whyTexts)).filter((d: string[]) => d.length),
      positioningFacts: (pos.resume_bullet_edits ?? []).flatMap((e: any) => findUnsupportedClaims(e.after, { profile }).map((v) => `${v.kind} "${v.claim}"`)),
      positioningQualifiers: (pos.resume_bullet_edits ?? []).flatMap((e: any) => addedQualifiers(e.before, e.after)),
      letterFacts: findUnsupportedClaims(cl.letter, { profile, job: jobText, allowJobNumbers: true }).map((v) => `${v.kind} "${v.claim}"`),
      letterRules: findLetterRuleViolations(cl.letter, { profile, job: jobText }).map((v) => v.claim),
    }
    results.push({ run: n, decision: r.decision, score: r.score, why, risks, positioning: pos, letter: cl.letter, checks })

    console.log(`JobFit ${r.decision} ${r.score}`)
    why.forEach((w, i) => console.log(`  WHY ${i + 1} [${w.keyword}] ${w.lead}\n        -> ${w.action}`))
    risks.forEach((x, i) => console.log(`  RISK ${i + 1} [${x.keyword}] ${x.gap}`))
    for (const e of pos.resume_bullet_edits ?? []) console.log(`  EDIT: ${e.before}\n     -> ${e.after}`)
    console.log("LETTER:\n" + cl.letter)
    console.log("CHECKS:", JSON.stringify(checks, null, 1))
  }
  console.log("\nSCORES:", results.map((x) => `${x.decision} ${x.score}`).join(" | "))
  if (OUT) writeFileSync(OUT, JSON.stringify(results, null, 2))
}

main().catch((e) => { console.error(e); process.exit(1) })
