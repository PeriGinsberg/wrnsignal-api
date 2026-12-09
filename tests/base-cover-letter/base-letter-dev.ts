#!/usr/bin/env tsx
// Base cover letter, live test against the local dev server and the DEV
// database, on the test copy of a client (tests/dev-copy). As the demo coach,
// for each of the client's tracked jobs (or those named with --job):
//   1. saves the base letter (PUT /api/coach/clients/[id]/base-cover-letter;
//      the contact header and date are stripped on save) and generates the
//      cover letter (POST /api/coverletter)
//   2. deletes the base letter and generates again: the no-base letter
//   3. checks the base-mode letter: carryover from the company the base was
//      written for (any of its words left is a FAIL), unsupported claims,
//      dashes, the opener; prints both letters with what changed
// The base letter is saved again at the end so it shows in the dashboard.
// Writes a side-by-side HTML page to --out when given.
//
// Signs in WITHOUT a password or an email: an admin sign-in link is generated
// and exchanged on the spot (nothing is sent). DEV ONLY. Credentials come
// from the environment; this file never reads a .env file.
//
//   node --use-system-ca --env-file=.env.local --env-file=.env.development.local \
//     node_modules/tsx/dist/cli.mjs tests/base-cover-letter/base-letter-dev.ts \
//     --base <letter.txt> --written-for "<company>" [--job "<company>"]... [--out <page.html>]

import { readFileSync, writeFileSync } from "node:fs"
import { createClient } from "@supabase/supabase-js"
import { findUnsupportedClaims, findCarryover } from "../../app/api/_lib/factCheck"
import { wordDiff, keptShare, droppedSentences } from "../../lib/text/wordDiff"
import { splitBaseLetter, educationUnit, educationClause } from "../../lib/coverletter/baseLetterEdit"
import { findLetterRuleViolations, RULE } from "../../lib/coverletter/letterRules"

// The house rules (lib/coverletter/letterRules.ts), one line each.
function ruleReport(letter: string, sources: string, job: string): Array<{ rule: string; ok: boolean; detail: string }> {
  const vs = findLetterRuleViolations(letter, { profile: sources, job })
  const of = (pred: (c: string, k: string) => boolean) => vs.filter((v) => pred(v.claim, v.kind))
  const row = (rule: string, hits: typeof vs) => ({ rule, ok: !hits.length, detail: hits.map((v) => (v.kind === "relabel" ? v.claim : v.sentence || v.claim).slice(0, 90)).join(" | ") })
  return [
    row("1 no gap sentence", of((c) => c === RULE.gap)),
    row("2 no company description / aligns with", of((c) => c === RULE.company)),
    row("3 no generic close", of((c) => c === RULE.close)),
    row("4 full education in the opener", of((c) => c.startsWith(RULE.education))),
    row("5 dated why-this-job sentence", of((c) => c.startsWith(RULE.why))),
    row("6 experience in the resume's words", of((_, k) => k === "relabel")),
    row("7 no 'excited to apply' in the first sentence", of((c) => c === RULE.opener)),
    row("8 sentences about the candidate go on with 'I'", of((c) => c === RULE.subject)),
    row("10 closes on interest in the role + a conversation", of((c) => c === RULE.nextStep)),
    row("11 no vague filler about the job", of((c) => c.startsWith(RULE.vague))),
    row("12 qualifiers stay on their resume line", of((c) => c.startsWith(RULE.qualifier))),
    {
      rule: "9 'Dear Hiring Manager,' ... 'Sincerely,' + name",
      ok: letter.startsWith("Dear Hiring Manager,\n\n") && /\n\nSincerely,\n\S[^\n]*$/.test(letter),
      detail: "",
    },
  ]
}

const DEV_REF = "zydrqckpwidipwbhrfgd"
const BASE_URL = process.env.SMOKE_BASE_URL || "http://localhost:3000"
const COACH = "peri+democoach@workforcereadynow.com"
const CLIENT_EMAIL = "jasyn.test@dev.local"

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}
function args(name: string): string[] {
  return process.argv.flatMap((a, i) => (a === name && process.argv[i + 1] ? [process.argv[i + 1]] : []))
}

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

async function call(token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const j = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${method} ${path} ${res.status} ${JSON.stringify(j).slice(0, 300)}`)
  return j
}

async function main() {
  const basePath = arg("--base")
  const writtenFor = arg("--written-for") ?? null
  if (!basePath) throw new Error("--base <letter.txt> is required")
  const rawBase = readFileSync(basePath, "utf8")
  const onlyJobs = args("--job").map((j) => j.toLowerCase())
  const out = arg("--out")
  const noBaseFor = args("--no-base-for").map((j) => j.toLowerCase())

  const { data: client } = await admin.from("client_profiles").select("id, name, profile_text").eq("email", CLIENT_EMAIL).single()
  if (!client || !/\(TEST COPY\)$/.test(client.name)) throw new Error("test copy not found; run tests/dev-copy first")
  const { data: apps } = await admin.from("signal_applications").select("id, jobfit_run_id, company_name, job_title, signal_decision, signal_score").eq("profile_id", client.id)
  const jobs = (apps ?? []).filter((a) => !onlyJobs.length || onlyJobs.includes(String(a.company_name).toLowerCase()))
  const token = await tokenFor(COACH)
  const basePathUrl = `/api/coach/clients/${client.id}/base-cover-letter`
  const put = () => call(token, "PUT", basePathUrl, { letter_text: rawBase, written_for: writtenFor, source: "paste" })

  await put()
  const saved = (await call(token, "GET", basePathUrl)).baseLetter
  const base: string = saved.letter_text
  console.log(`Base saved (written for ${saved.written_for}). Header stripped: ${!/@|\(\d{3}\)|December 8, 2026/.test(base)}. Starts: "${base.slice(0, 40)}..."`)

  const page: string[] = []
  let failed = false
  for (const app of jobs) {
    const { data: run } = await admin.from("jobfit_runs").select("job_description, persona_id").eq("id", app.jobfit_run_id).single()
    const { data: persona } = await admin.from("client_personas").select("resume_text").eq("id", run!.persona_id).single()
    const sources = `${client.profile_text ?? ""}\n${persona?.resume_text ?? ""}`

    await put()
    const withBase = await call(token, "POST", `/api/coverletter?client_profile_id=${client.id}`, { application_id: app.id })
    const wantNoBase = !noBaseFor.length || noBaseFor.includes(String(app.company_name).toLowerCase())
    let noBase: any = null
    if (wantNoBase) {
      await call(token, "DELETE", basePathUrl)
      noBase = await call(token, "POST", `/api/coverletter?client_profile_id=${client.id}`, { application_id: app.id })
    }
    const rulesWith = ruleReport(withBase.letter, `${sources}\n${base}`, run!.job_description)
    const rulesWithout = noBase ? ruleReport(noBase.letter, sources, run!.job_description) : []
    for (const r of [...rulesWith, ...rulesWithout]) failed ||= !r.ok

    const letter: string = withBase.letter
    const claims = findUnsupportedClaims(letter, { profile: `${sources}\n${base}`, job: run!.job_description, allowJobNumbers: true })
    const carry = findCarryover(letter, { base, writtenFor, allowed: `${sources}\n${run!.job_description}` })
    const writtenForLeft = String(writtenFor || "").split(/\s+/).filter((w) => w.length > 2 && !new RegExp(`\\b${w}\\b`, "i").test(`${sources}\n${run!.job_description}`))
      .filter((w) => new RegExp(`\\b${w}\\b`, "i").test(letter))
    const parts = wordDiff(base, letter)
    const fail = carry.length > 0 || writtenForLeft.length > 0
    failed ||= fail

    console.log(`\n################ ${app.company_name} | ${app.job_title} (JobFit ${app.signal_decision} ${app.signal_score})`)
    console.log(`\n=== WITH base (reused: ${withBase.reused}) ===\n${letter}`)
    if (noBase) console.log(`\n=== WITHOUT base (reused: ${noBase.reused}) ===\n${noBase.letter}`)
    const showRules = (label: string, rs: typeof rulesWith) => {
      console.log(`\n=== Rules, ${label} ===`)
      for (const r of rs) console.log(`  ${r.ok ? "pass" : "FAIL"}  ${r.rule}${r.ok ? "" : `: ${r.detail}`}`)
    }
    showRules("with base", rulesWith)
    if (noBase) showRules("without base", rulesWithout)
    console.log("\n=== Checks (with base) ===")
    console.log(`carryover: ${fail ? "FAIL" : "pass"} | flagged: ${JSON.stringify(carry.map((v) => v.claim))} | "${writtenFor}" words left: ${JSON.stringify(writtenForLeft)}`)
    console.log("unsupported claims:", JSON.stringify(claims.map((v) => v.claim)))
    const eduUnit = educationUnit(splitBaseLetter(base))
    const eduText = eduUnit ? educationClause(eduUnit.text) ?? eduUnit.text : ""
    const flatT = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
    const eduKept = !eduText || flatT(letter).includes(flatT(eduText))
    failed ||= !eduKept
    console.log(`education sentence kept word for word: ${eduKept ? "pass" : "FAIL"}`)
    console.log("em or en dashes:", /[—–]/.test(letter), "| contact:", JSON.stringify(withBase.contact))
    console.log("words:", letter.split(/\s+/).length, "with base,", noBase ? String(noBase.letter).split(/\s+/).length : "-", "without | kept from base:", `${Math.round(keptShare(parts) * 100)}%`)
    console.log("taken out of the base:")
    for (const t of droppedSentences(parts)) console.log("  -", t)

    const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;")
    const rulesHtml = (rs: typeof rulesWith) => `<table class="rules">${rs.map((r) => `<tr><td class="${r.ok ? "ok" : "bad"}">${r.ok ? "pass" : "FAIL"}</td><td>${esc(r.rule)}${r.ok ? "" : `<br><small>${esc(r.detail)}</small>`}</td></tr>`).join("")}</table>`
    const marked = parts.filter((p) => p.kind !== "removed").map((p) => (p.kind === "added" ? `<mark>${esc(p.text)}</mark>` : esc(p.text))).join("")
    page.push(`<h2>${esc(app.company_name)}: ${esc(app.job_title)} <small>JobFit ${app.signal_decision} ${app.signal_score}</small></h2>
<p class="meta">Kept from base: <b>${Math.round(keptShare(parts) * 100)}%</b> &middot; carryover: <b class="${fail ? "bad" : "ok"}">${fail ? "FAIL " + esc(JSON.stringify([...carry.map((v) => v.claim), ...writtenForLeft])) : "none"}</b> &middot; education kept: <b class="${eduKept ? "ok" : "bad"}">${eduKept ? "yes" : "NO"}</b> &middot; unsupported claims: ${claims.length ? esc(JSON.stringify(claims.map((v) => v.claim))) : "none"}</p>
<div class="cols"><div><h3>With base letter <small>(highlight = new wording)</small></h3><pre>${marked}</pre>
<h4>Taken out of the base</h4><ul>${droppedSentences(parts).map((t) => `<li><s>${esc(t)}</s></li>`).join("")}</ul></div>
<div><h3>Without base letter</h3>${noBase ? `<pre>${esc(String(noBase.letter))}</pre>` : "<p><i>Not generated for this job.</i></p>"}</div></div>
<div class="cols"><div>${rulesHtml(rulesWith)}</div><div>${noBase ? rulesHtml(rulesWithout) : ""}</div></div>`)
  }

  await put()
  console.log("\nBase letter saved again for the dashboard.")
  if (out) {
    writeFileSync(out, `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Base cover letter test</title><style>
body{font:14px/1.5 system-ui,sans-serif;margin:24px;color:#1b2430}h2{margin-top:36px;border-top:1px solid #ccd;padding-top:16px}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:24px}pre{white-space:pre-wrap;font:inherit;background:#f6f7f9;padding:14px;border-radius:6px}
mark{background:rgba(45,212,191,.3)}.rules td{padding:2px 8px;vertical-align:top}.bad{color:#b42318}.ok{color:#067647}.meta{color:#445}small{color:#667;font-weight:normal}s{color:#667}
</style></head><body><h1>${client.name.replace(/&/g, "&amp;").replace(/</g, "&lt;")}: base letter vs no base</h1>
<h3>Base letter as saved (written for ${saved.written_for})</h3><pre>${base.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre>${page.join("\n")}</body></html>`)
    console.log("Side by side:", out)
  }
  if (failed) process.exit(2)
}

main().catch((e) => { console.error(e); process.exit(1) })
