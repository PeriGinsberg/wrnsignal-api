#!/usr/bin/env tsx
// tests/intel/tag-test.ts
//
// READ-ONLY against the database. The Step 2 tagging test: 50 saved jobs
// (a fixed sample, the same every run) tagged by Claude Opus 5.5 and Claude
// Haiku 5.5 for role tag, city and work mode from the full description, plus
// the industry of each of their companies. Writes a report to
// tests/intel/results/ (gitignored) and prints the measured cost with the
// projection to a full run. Nothing is written to Supabase.
//
// The report shows job titles, company names and job description text, no
// client names.
//
//   ANTHROPIC_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY in the shell
//   NODE_OPTIONS=--use-system-ca npx tsx tests/intel/tag-test.ts --target prod [--n 50]

import { createHash } from "node:crypto"
import { mkdirSync, writeFileSync } from "node:fs"
import Anthropic from "@anthropic-ai/sdk"
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod"
import { z } from "zod"
import { all } from "../../lib/intel/plan"
import { INDUSTRY_TAGS, NOT_CLEAR, NO_ROLE_TAG, ROLE_TAGS, ROLE_TAG_NAMES } from "../../lib/intel/roles"
import { arg, connect } from "./cli"

// $ per million tokens: input, output, cache read, cache write (5 min)
const MODELS = {
  "claude-opus-5-5": { in: 4, out: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-haiku-5-5": { in: 0.1, out: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
} as const
type Model = keyof typeof MODELS
const FULL_JOBS = 2309
const FULL_COMPANIES = 2452

// ── prompts ───────────────────────────────────────────────────────────────────
const JOB_SYSTEM = `You tag saved job postings for a career coaching firm's company database.

From the job title and the full job description, return:

1. role_tag: the ONE tag from the list below that best fits what this person would do day to day. Judge by the work, not the company's industry: a marketing coordinator at a hospital is Brand marketing, not a healthcare tag. Seniority (intern, co-op, entry level, full time) does not change the tag. If no tag fits, or the posting is too thin to tell, return "${NO_ROLE_TAG}".

Start from the job title. If the title names a specific role that matches one tag (for example "Direct Lending Specialist", "Brand Manager", "Recruiter"), use that tag. If the title is broad (for example "Marketing Coordinator", "Client Solutions", "Operations & Strategy") and the description clearly shows what the work is, tag by the description. If the title is unknown or generic ("Unknown Role", "Associate", "Analyst", "Intern") and the description does not clearly state the role, return "${NO_ROLE_TAG}".

${ROLE_TAGS.map((r) => `- ${r.tag}: ${r.scope}`).join("\n")}

2. cities: where this job is based, each as "City, ST" for the US (two-letter state) or "City, Country" elsewhere. Only a stated job location counts: a location line for this posting, or a sentence saying where this role works ("based in", "this role is located in", "work from our Chicago office"). These do NOT count: where the company is headquartered, a list of the company's offices, a pay or legal disclosure that names a city or state, and anything you know about the company. If the posting states several locations for this job, return all of them, in the order named. If no job location is stated, return an empty list.

3. work_mode: "remote", "hybrid" or "onsite" only when the description says so; otherwise "not stated".

4. why: at most 15 words, quoting or pointing to what decided the role tag and the cities.`

const COMPANY_SYSTEM = `You tag companies for a career coaching firm's company database.

Given a company name, its website if known, job titles saved there and an excerpt from one of its job descriptions, return industry_tags: one tag, or two when the company clearly spans both, from this list. Tag the company's own business, not the roles: a bank hiring software engineers is Banking. If you cannot tell, return ["${NOT_CLEAR}"].

${INDUSTRY_TAGS.map((t) => `- ${t}`).join("\n")}

Also return why: at most 15 words.`

const JobOut = z.object({
  role_tag: z.enum([...ROLE_TAG_NAMES, NO_ROLE_TAG] as [string, ...string[]]),
  cities: z.array(z.string()),
  work_mode: z.enum(["remote", "hybrid", "onsite", "not stated"]),
  why: z.string(),
})
const CompanyOut = z.object({
  industry_tags: z.array(z.enum([...INDUSTRY_TAGS, NOT_CLEAR] as unknown as [string, ...string[]])),
  why: z.string(),
})

// ── calls ─────────────────────────────────────────────────────────────────────
type Usage = { calls: number; failed: number; in: number; out: number; cacheRead: number; cacheWrite: number }
const zero = (): Usage => ({ calls: 0, failed: 0, in: 0, out: 0, cacheRead: 0, cacheWrite: 0 })
const cost = (m: Model, u: Usage) => {
  const p = MODELS[m]
  return (u.in * p.in + u.out * p.out + u.cacheRead * p.cacheRead + u.cacheWrite * p.cacheWrite) / 1e6
}

const client = new Anthropic()

async function ask<T>(model: Model, system: string, user: string, schema: z.ZodType<T>, u: Usage): Promise<T | { error: string }> {
  try {
    const res = await client.messages.parse({
      model,
      max_tokens: 4000,
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: user }],
      output_config: { effort: "low", format: zodOutputFormat(schema) },
    } as any)
    const us: any = res.usage ?? {}
    u.calls++; u.in += us.input_tokens ?? 0; u.out += us.output_tokens ?? 0
    u.cacheRead += us.cache_read_input_tokens ?? 0; u.cacheWrite += us.cache_creation_input_tokens ?? 0
    if (res.stop_reason === "refusal") { u.failed++; return { error: "refusal" } }
    if (!res.parsed_output) { u.failed++; return { error: `no output (${res.stop_reason})` } }
    return res.parsed_output as T
  } catch (e) {
    u.failed++
    return { error: e instanceof Error ? e.message.slice(0, 200) : String(e) }
  }
}

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) await fn(items[i++]) }))
}

// ── main ──────────────────────────────────────────────────────────────────────
async function main() {
  const { db, target } = connect()
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("Set ANTHROPIC_API_KEY in the shell")
  const N = Number(arg("--n") ?? 50)
  // --models opus | haiku | opus,haiku (default both); --label names the report file
  const pick = (arg("--models") ?? "opus,haiku").split(",").map((s) => s.trim())
  for (const m of Object.keys(MODELS) as Model[]) if (!pick.some((p) => m.includes(p))) delete (MODELS as Record<string, unknown>)[m]
  if (!Object.keys(MODELS).length) throw new Error("--models matched nothing")
  const label = arg("--label")
  // --rows 11,22,26 runs only those jobs of the fixed sample (numbering kept), and no companies
  const rows = arg("--rows") ? new Set(arg("--rows")!.split(",").map((s) => Number(s.trim()))) : null
  console.log(`[intel tag test] target=${target}, ${N} jobs, read-only, models ${Object.keys(MODELS).join(" + ")}`)

  type Ev = { id: string; signal_application_id: string | null; company_id: string | null; job_title: string | null; company_name: string | null; location: string | null }
  const ev = await all<Ev>(db, "intel_job_evidence", "id, signal_application_id, company_id, job_title, company_name, location")
  // fixed sample: order by a hash of the id, so every run picks the same rows
  const h = (s: string) => createHash("md5").update(`tag-test:${s}`).digest("hex")
  const sample = ev.filter((e) => e.signal_application_id).sort((a, b) => h(a.id).localeCompare(h(b.id))).slice(0, N)

  const appIds = sample.map((e) => e.signal_application_id!)
  const { data: apps, error: aErr } = await db.from("signal_applications").select("id, jobfit_run_id").in("id", appIds)
  if (aErr) throw new Error(aErr.message)
  const runOf = new Map((apps ?? []).map((a) => [a.id, a.jobfit_run_id as string | null]))
  const desc = new Map<string, string>()
  const named = [...runOf.values()].filter((x): x is string => !!x)
  if (named.length) {
    const { data, error } = await db.from("jobfit_runs").select("id, job_description").in("id", named)
    if (error) throw new Error(error.message)
    const byRun = new Map((data ?? []).map((r) => [r.id, r.job_description as string | null]))
    for (const [app, run] of runOf) { const d = run ? byRun.get(run) : null; if (d && d.trim().length >= 200) desc.set(app, d.trim()) }
  }
  const missing = appIds.filter((a) => !desc.has(a))
  if (missing.length) {
    const { data, error } = await db.from("jobfit_runs").select("application_id, job_description").in("application_id", missing).order("created_at", { ascending: false })
    if (error) throw new Error(error.message)
    for (const r of data ?? []) if (!desc.has(r.application_id) && (r.job_description ?? "").trim().length >= 200) desc.set(r.application_id, r.job_description.trim())
  }

  // companies of the sample, with up to 5 saved job titles each
  const compIds = [...new Set(sample.map((e) => e.company_id).filter((x): x is string => !!x))]
  const { data: comps, error: cErr } = await db.from("intel_companies").select("id, name, domain, industry_tags").in("id", compIds)
  if (cErr) throw new Error(cErr.message)
  const titles = new Map<string, string[]>()
  for (const e of ev) if (e.company_id && compIds.includes(e.company_id) && e.job_title) {
    const t = titles.get(e.company_id) ?? []
    if (t.length < 5 && !t.includes(e.job_title)) t.push(e.job_title)
    titles.set(e.company_id, t)
  }
  const excerptFor = new Map<string, string>()
  for (const e of sample) if (e.company_id && !excerptFor.has(e.company_id) && desc.has(e.signal_application_id!)) excerptFor.set(e.company_id, desc.get(e.signal_application_id!)!.slice(0, 1500))

  console.log(`sample: ${sample.length} jobs (${sample.filter((e) => desc.has(e.signal_application_id!)).length} with a description), ${compIds.length} companies`)

  // ── run ─────────────────────────────────────────────────────────────────────
  const models = Object.keys(MODELS) as Model[]
  const jobU = Object.fromEntries(models.map((m) => [m, zero()])) as Record<Model, Usage>
  const compU = Object.fromEntries(models.map((m) => [m, zero()])) as Record<Model, Usage>
  const jobRes = new Map<string, Partial<Record<Model, z.infer<typeof JobOut> | { error: string }>>>()
  const compRes = new Map<string, Partial<Record<Model, z.infer<typeof CompanyOut> | { error: string }>>>()

  const picked = rows ? sample.filter((_, i) => rows.has(i + 1)) : sample
  const jobTasks = picked.flatMap((e) => models.map((m) => ({ e, m })))
  await pool(jobTasks, 6, async ({ e, m }) => {
    const d = desc.get(e.signal_application_id!)
    const user = `Job title: ${e.job_title ?? "(none)"}\nCompany: ${e.company_name ?? "(none)"}\n\n` +
      (d ? `Job description:\n${d}` : `No job description was saved. Tag the role from the title alone; cities empty unless the title names one.`)
    const r = await ask(m, JOB_SYSTEM, user, JobOut, jobU[m])
    jobRes.set(e.id, { ...(jobRes.get(e.id) ?? {}), [m]: r })
  })
  const compTasks = (rows ? [] : comps ?? []).flatMap((c) => models.map((m) => ({ c, m })))
  await pool(compTasks, 6, async ({ c, m }) => {
    const user = `Company: ${c.name}\nWebsite: ${c.domain ?? "(unknown)"}\nSaved job titles: ${(titles.get(c.id) ?? []).join("; ") || "(none)"}\n\n` +
      `Excerpt from one job description:\n${excerptFor.get(c.id) ?? "(none)"}`
    const r = await ask(m, COMPANY_SYSTEM, user, CompanyOut, compU[m])
    compRes.set(c.id, { ...(compRes.get(c.id) ?? {}), [m]: r })
  })

  // ── report ──────────────────────────────────────────────────────────────────
  const ok = <T,>(r: T | { error: string } | undefined): r is T => !!r && !("error" in (r as object))
  const [A, B] = models
  const show = (r: any) => (r ? ("error" in r ? `ERROR: ${r.error}` : null) : "not run")
  let agreeRole = 0, agreeCity = 0, agreeMode = 0, bothJobs = 0
  for (const e of sample) {
    const r = jobRes.get(e.id) ?? {}
    const a = r[A], b = r[B]
    if (ok(a) && ok(b)) {
      bothJobs++
      if (a.role_tag === b.role_tag) agreeRole++
      if (a.cities.join("|").toLowerCase() === b.cities.join("|").toLowerCase()) agreeCity++
      if (a.work_mode === b.work_mode) agreeMode++
    }
  }
  let agreeInd = 0, bothComp = 0
  for (const c of comps ?? []) {
    const r = compRes.get(c.id) ?? {}
    const a = r[A], b = r[B]
    if (ok(a) && ok(b)) { bothComp++; if ([...a.industry_tags].sort().join("|") === [...b.industry_tags].sort().join("|")) agreeInd++ }
  }

  const money = (x: number) => `$${x.toFixed(x < 1 ? 4 : 2)}`
  const lines: string[] = []
  const P = (s = "") => lines.push(s)
  P(`# Company Intel tagging test, ${new Date().toISOString().slice(0, 10)}`)
  P()
  P(`Target ${target}. ${sample.length} saved jobs (fixed sample), ${sample.filter((e) => desc.has(e.signal_application_id!)).length} with a full description; ${(comps ?? []).length} companies. Effort low on both models. Read-only: nothing written to the database. `)
  P()
  P(`## Cost`)
  P()
  P(`| Model | Job calls (failed) | Job cost | Per job | Company calls (failed) | Company cost | Per company | Full run, standard | Full run, Batch API |`)
  P(`|---|---|---|---|---|---|---|---|---|`)
  for (const m of models) {
    const jc = cost(m, jobU[m]), cc = cost(m, compU[m])
    const pj = jc / Math.max(1, jobU[m].calls), pc = cc / Math.max(1, compU[m].calls)
    const full = pj * FULL_JOBS + pc * FULL_COMPANIES
    P(`| ${m} | ${jobU[m].calls} (${jobU[m].failed}) | ${money(jc)} | ${money(pj)} | ${compU[m].calls} (${compU[m].failed}) | ${money(cc)} | ${money(pc)} | ${money(full)} | ${money(full / 2)} |`)
  }
  P()
  P(`Tokens:`)
  for (const m of models) for (const [k, u] of [["jobs", jobU[m]], ["companies", compU[m]]] as const)
    P(`- ${m} ${k}: input ${u.in}, output ${u.out}, cache read ${u.cacheRead}, cache write ${u.cacheWrite}`)
  P()
  P(`Full run = ${FULL_JOBS} jobs + ${FULL_COMPANIES} companies at the measured average. Batch API is half price.`)
  P()
  if (B) {
    P(`## Opus and Haiku agree`)
    P()
    P(`- Role tag: ${agreeRole} of ${bothJobs}`)
    P(`- City: ${agreeCity} of ${bothJobs}`)
    P(`- Work mode: ${agreeMode} of ${bothJobs}`)
    P(`- Industry: ${agreeInd} of ${bothComp}`)
    P()
    P(`Agreement is not accuracy.`)
    P()
  }
  P(`Mark each row below right or wrong against the description.`)
  P()
  P(`## Jobs`)
  P()
  sample.forEach((e, i) => {
    if (rows && !rows.has(i + 1)) return
    const r = jobRes.get(e.id) ?? {}
    const d = desc.get(e.signal_application_id!)
    const same = !B || ok(r[A]) && ok(r[B]) && r[A].role_tag === r[B].role_tag && r[A].cities.join("|") === r[B].cities.join("|")
    P(`### ${i + 1}. ${e.job_title ?? "(no title)"} at ${e.company_name ?? "(no company)"}${same ? "" : "  (models differ)"}`)
    P()
    P(`Location saved now: ${e.location?.trim() || "none"}. Description: ${d ? `${d.length} characters` : "none, title only"}.`)
    P()
    P(`| | Role tag | Cities | Work mode | Why | Right? |`)
    P(`|---|---|---|---|---|---|`)
    for (const m of models) {
      const x = r[m]
      const err = show(x)
      P(err ? `| ${m} | ${err} | | | | |` : `| ${m} | ${(x as any).role_tag} | ${(x as any).cities.join("; ") || "none"} | ${(x as any).work_mode} | ${String((x as any).why).replace(/\|/g, "/")} | |`)
    }
    P()
    if (d) { P(`<details><summary>Description</summary>`); P(); P("```"); P(d.replace(/```/g, "'''")); P("```"); P(`</details>`); P() }
  })
  P(`## Companies`)
  P()
  P(`| Company | Website | Saved titles | ${models.join(" | ")} | Right? |`)
  P(`|---|---|---|${models.map(() => "---|").join("")}---|`)
  for (const c of rows ? [] : comps ?? []) {
    const r = compRes.get(c.id) ?? {}
    const cell = (x: any) => show(x) ?? `${x.industry_tags.join(", ")} (${String(x.why).replace(/\|/g, "/")})`
    P(`| ${c.name} | ${c.domain ?? ""} | ${(titles.get(c.id) ?? []).join("; ").replace(/\|/g, "/")} | ${models.map((m) => cell(r[m])).join(" | ")} | |`)
  }

  mkdirSync("tests/intel/results", { recursive: true })
  const file = `tests/intel/results/tag-test-${new Date().toISOString().slice(0, 10)}${label ? `-${label}` : ""}.md`
  writeFileSync(file, lines.join("\n"))

  console.log(`\ncost:`)
  for (const m of models) {
    const jc = cost(m, jobU[m]), cc = cost(m, compU[m])
    const full = (jc / Math.max(1, jobU[m].calls)) * FULL_JOBS + (cc / Math.max(1, compU[m].calls)) * FULL_COMPANIES
    console.log(`  ${m}: test ${money(jc + cc)} (jobs ${money(jc)}, companies ${money(cc)}), failed ${jobU[m].failed + compU[m].failed}; full run ${money(full)}, Batch API ${money(full / 2)}`)
  }
  if (B) console.log(`agree: role ${agreeRole}/${bothJobs}, city ${agreeCity}/${bothJobs}, work mode ${agreeMode}/${bothJobs}, industry ${agreeInd}/${bothComp}`)
  console.log(`report: ${file}`)
}

main().catch((e) => { console.error(e); process.exit(1) })
