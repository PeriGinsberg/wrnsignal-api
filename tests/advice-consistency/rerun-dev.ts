#!/usr/bin/env tsx
// Advice consistency, live rerun against the local dev server and the DEV
// database. Reruns JobFit, Positioning and the cover letter for three of the
// demo client's tracked jobs (the 2026-12-07 audit jobs) and prints what each
// one says, so the Why advice can be compared with the resume edits and the
// letter. Each JobFit rerun attaches to the job's existing tracker row.
//
// Signs in WITHOUT a password or an email: an admin sign-in link is generated
// and exchanged on the spot (nothing is sent).
//
// DEV ONLY: refuses any SUPABASE_URL but dev's. Credentials come from the
// environment; this file never reads a .env file.
//
//   node --use-system-ca --env-file=.env.local --env-file=.env.development.local \
//     node_modules/tsx/dist/cli.mjs tests/advice-consistency/rerun-dev.ts [out.json]

import { writeFileSync } from "fs"
import { createClient } from "@supabase/supabase-js"
import { findUnsupportedClaims } from "../../app/api/_lib/factCheck"

const DEV_REF = "zydrqckpwidipwbhrfgd"
const BASE = process.env.SMOKE_BASE_URL || "http://localhost:3000"
const CLIENT = "peri+demojordan@workforcereadynow.com"
// The audit's three jobs: Focus Financial, Evergreen Private Wealth, IEQ Capital.
const APPLICATIONS = [
  "9d791327-290a-461b-8880-40a3df2d7ea8",
  "de57d7c9-44f6-496c-857b-900e68703b42",
  "c22460b3-937a-439f-92a2-10f3d16315af",
]

function need(name: string): string {
  const v = process.env[name]
  if (!v) { console.error(`${name} is not set.`); process.exit(1) }
  return v
}
const url = need("SUPABASE_URL")
if (!url.includes(DEV_REF)) { console.error("Refusing: SUPABASE_URL is not dev."); process.exit(1) }
const admin = createClient(url, need("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } })
const anon = createClient(url, need("NEXT_PUBLIC_SUPABASE_ANON_KEY"), { auth: { persistSession: false } })

async function tokenFor(email: string): Promise<string> {
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email })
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
  const token = await tokenFor(CLIENT)
  const results: any[] = []
  for (const appId of APPLICATIONS) {
    const { data: app } = await admin.from("signal_applications").select("id, jobfit_run_id, company_name, job_title, job_url").eq("id", appId).single()
    const { data: run } = await admin.from("jobfit_runs").select("job_description, persona_id").eq("id", app!.jobfit_run_id).single()
    const { data: persona } = await admin.from("client_personas").select("resume_text").eq("id", run!.persona_id).single()
    const { data: prof } = await admin.from("client_profiles").select("profile_text").ilike("email", CLIENT).single()

    console.log(`\n=== ${app!.company_name} | ${app!.job_title}`)
    const jf = await post(token, "/api/jobfit", {
      job: run!.job_description, job_title: app!.job_title, company_name: app!.company_name,
      job_url: app!.job_url, persona_id: run!.persona_id, application_id: appId, force: true,
    })
    const pos = await post(token, "/api/positioning", { application_id: appId })
    const cl = await post(token, "/api/coverletter", { application_id: appId })

    const source = `${prof?.profile_text ?? ""}\n${persona?.resume_text ?? ""}`
    const letterClaims = findUnsupportedClaims(cl.letter, { profile: source, job: run!.job_description, allowJobNumbers: true })
    results.push({ app: app!.company_name, jobfit: jf, positioning: pos, coverletter: cl, letterClaims })

    console.log(`JobFit ${jf.decision} ${jf.score} | run ${jf.jobfit_run_id}`)
    console.log("positioning_strategy:", JSON.stringify(jf.positioning_strategy))
    console.log("cover_letter_strategy:", JSON.stringify(jf.cover_letter_strategy))
    for (const w of jf.why_structured ?? []) console.log(`  WHY [${w.keyword}] ACTION: ${w.action}`)
    for (const r of jf.risk_structured ?? []) console.log(`  RISK [${r.keyword}] ${r.gap}`)
    console.log("POS lead_with:", JSON.stringify((pos.arrange_resume?.lead_with ?? []).map((x: any) => x.action)))
    console.log("POS summary:", pos.summary_statement?.recommended_summary)
    for (const e of pos.resume_bullet_edits ?? []) console.log(`  EDIT: ${e.before}\n     -> ${e.after}`)
    console.log("LETTER:\n" + cl.letter)
    console.log("letter unsupported claims:", JSON.stringify(letterClaims))
  }
  if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(results, null, 2))
}

main().catch((e) => { console.error(e); process.exit(1) })
