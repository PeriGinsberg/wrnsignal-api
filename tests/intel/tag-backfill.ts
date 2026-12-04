#!/usr/bin/env tsx
// tests/intel/tag-backfill.ts
//
// Company Intel Step 2 backfill (docs/intel-tagging-plan.md): tags every saved
// job (intel_job_evidence) and company (intel_companies) that is not tagged
// yet, with the prompts in lib/intel/tagging.ts on Claude Opus 5.5.
//
// Dry run (the default): tags the first --jobs N (20) untagged jobs and
// --companies N (20) untagged companies with the standard API, prints what
// would be written and the measured cost with the projection to a full run.
// Writes NOTHING to the database.
//
// --write: the full run through the Message Batches API (half price). Jobs go
// first as one batch; companies follow as a second batch only if the jobs'
// actual cost plus the companies' worst case stays under --max-cost (default
// $20). It refuses to start if the jobs' worst case alone is over --max-cost,
// so the total can never pass it.
// Only empty rows are written: a job with tagged_at set or a company with
// industry_source set is never touched, and a job's location is filled from
// its first Claude city only when it has none. The batch ids are kept in
// tests/intel/results/tag-backfill-<target>.json, so a stopped run picks up
// the same batches when run again instead of paying twice.
//
// Prints job titles and company names, no client names.
//
//   ANTHROPIC_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY in the shell
//   NODE_OPTIONS=--use-system-ca npx tsx tests/intel/tag-backfill.ts --target prod [--jobs 20 --companies 20]
//   NODE_OPTIONS=--use-system-ca npx tsx tests/intel/tag-backfill.ts --target prod --write [--max-cost 20]

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import Anthropic from "@anthropic-ai/sdk"
import type { SupabaseClient } from "@supabase/supabase-js"
import { all } from "../../lib/intel/plan"
import {
  COMPANY_SYSTEM, CompanyOut, JOB_SYSTEM, JobOut, TAG_MODEL, companyParams, companyPatch, jobParams, jobPatch,
  loadDescriptions, readAnswer, usageCost, type CompanyInput, type CompanyTag, type JobInput, type JobTag,
} from "../../lib/intel/tagging"
import { arg, connect } from "./cli"

type Ev = { id: string; signal_application_id: string | null; company_id: string | null; job_title: string | null; company_name: string | null; location: string | null; tagged_at: string | null }
type Co = { id: string; name: string; domain: string | null; industry_source: string | null }

const client = new Anthropic()
const money = (x: number) => `$${x.toFixed(2)}`
const blank = (v: string | null) => !(v ?? "").trim()

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) await fn(items[i++]) }))
}

// ── inputs ────────────────────────────────────────────────────────────────────
async function inputs(db: SupabaseClient, jobsN: number | null, companiesN: number | null) {
  const ev = await all<Ev>(db, "intel_job_evidence", "id, signal_application_id, company_id, job_title, company_name, location, tagged_at")
  const cos = await all<Co>(db, "intel_companies", "id, name, domain, industry_source")
  const jobs = ev.filter((e) => !e.tagged_at).slice(0, jobsN ?? undefined)
  const comps = cos.filter((c) => !c.industry_source).slice(0, companiesN ?? undefined)

  // descriptions for the jobs to tag and for the evidence of the companies to tag
  const compIds = new Set(comps.map((c) => c.id))
  const compEv = ev.filter((e) => e.company_id && compIds.has(e.company_id))
  const appIds = [...new Set([...jobs, ...compEv].map((e) => e.signal_application_id).filter((x): x is string => !!x))]
  const desc = await loadDescriptions(db, appIds)
  const d = (e: Ev) => (e.signal_application_id ? desc.get(e.signal_application_id) ?? null : null)

  const jobIn = new Map<string, JobInput>(jobs.map((e) => [e.id, { title: e.job_title, company: e.company_name, description: d(e) }]))
  const compIn = new Map<string, CompanyInput>()
  for (const c of comps) {
    const mine = compEv.filter((e) => e.company_id === c.id)
    const titles = [...new Set(mine.map((e) => e.job_title).filter((t): t is string => !!t))].slice(0, 5)
    const withDesc = mine.find((e) => d(e))
    compIn.set(c.id, { name: c.name, domain: c.domain, titles, excerpt: withDesc ? d(withDesc)!.slice(0, 1500) : null })
  }
  const untagged = { jobs: ev.filter((e) => !e.tagged_at).length, companies: cos.filter((c) => !c.industry_source).length }
  return { jobs, comps, jobIn, compIn, untagged, withDesc: jobs.filter((e) => d(e)).length }
}

// ── writes ────────────────────────────────────────────────────────────────────
async function writeJob(db: SupabaseClient, e: Ev, t: JobTag, at: string): Promise<{ tagged: boolean; locationFilled: boolean }> {
  const p = jobPatch(t, at)
  const { data, error } = await db.from("intel_job_evidence").update(p).eq("id", e.id).is("tagged_at", null).select("id")
  if (error) throw new Error(`job ${e.id}: ${error.message}`)
  let locationFilled = false
  if (data?.length && p.ai_cities.length && blank(e.location)) {
    const { data: l, error: lErr } = await db.from("intel_job_evidence").update({ location: p.ai_cities[0] }).eq("id", e.id).or("location.is.null,location.eq.").select("id")
    if (lErr) throw new Error(`job ${e.id} location: ${lErr.message}`)
    locationFilled = !!l?.length
  }
  return { tagged: !!data?.length, locationFilled }
}
async function writeCompany(db: SupabaseClient, c: Co, t: CompanyTag, at: string): Promise<boolean> {
  const { data, error } = await db.from("intel_companies").update(companyPatch(t, at)).eq("id", c.id).is("industry_source", null).select("id")
  if (error) throw new Error(`company ${c.id}: ${error.message}`)
  return !!data?.length
}

// ── dry run ───────────────────────────────────────────────────────────────────
async function dryRun(db: SupabaseClient, target: string) {
  const J = Number(arg("--jobs") ?? 20), C = Number(arg("--companies") ?? 20)
  const { jobs, comps, jobIn, compIn, untagged, withDesc } = await inputs(db, J, C)
  console.log(`[intel tag backfill] target=${target}, DRY RUN, writes nothing, ${TAG_MODEL}, standard API`)
  console.log(`untagged now: ${untagged.jobs} saved jobs, ${untagged.companies} companies`)
  console.log(`this dry run: ${jobs.length} jobs (${withDesc} with a description), ${comps.length} companies\n`)

  let jobCost = 0, compCost = 0, failed = 0
  const jr = new Map<string, JobTag | { error: string }>()
  const cr = new Map<string, CompanyTag | { error: string }>()
  await pool(jobs, 6, async (e) => {
    try { const m = await client.messages.create(jobParams(jobIn.get(e.id)!, "5m")); jobCost += usageCost(m.usage, false); jr.set(e.id, readAnswer(m, JobOut)) }
    catch (x) { jr.set(e.id, { error: x instanceof Error ? x.message.slice(0, 120) : String(x) }) }
  })
  await pool(comps, 6, async (c) => {
    try { const m = await client.messages.create(companyParams(compIn.get(c.id)!, "5m")); compCost += usageCost(m.usage, false); cr.set(c.id, readAnswer(m, CompanyOut)) }
    catch (x) { cr.set(c.id, { error: x instanceof Error ? x.message.slice(0, 120) : String(x) }) }
  })

  const at = new Date().toISOString()
  console.log(`SAVED JOBS (would write role_tag, ai_cities, work_mode, tagged_by, tagged_at; location only where empty)`)
  jobs.forEach((e, i) => {
    const r = jr.get(e.id)!
    if ("error" in r) { failed++; console.log(`${String(i + 1).padStart(2)}. ${e.job_title} at ${e.company_name}\n    FAILED: ${r.error}, stays untagged`); return }
    const p = jobPatch(r, at)
    const loc = blank(e.location) ? (p.ai_cities[0] ? `empty -> ${p.ai_cities[0]}` : "empty, stays empty") : `${e.location} (kept)`
    console.log(`${String(i + 1).padStart(2)}. ${e.job_title} at ${e.company_name}${jobIn.get(e.id)!.description ? "" : " [title only]"}`)
    console.log(`    role: ${p.role_tag} | cities: ${p.ai_cities.join("; ") || "none"} | mode: ${p.work_mode} | location: ${loc}`)
    console.log(`    why: ${r.why}`)
  })
  console.log(`\nCOMPANIES (would write industry_tags, industry_source = claude, industry_tagged_at)`)
  comps.forEach((c, i) => {
    const r = cr.get(c.id)!
    const ci = compIn.get(c.id)!
    if ("error" in r) { failed++; console.log(`${String(i + 1).padStart(2)}. ${c.name}: FAILED: ${r.error}, stays untagged`); return }
    const tags = companyPatch(r, at).industry_tags
    console.log(`${String(i + 1).padStart(2)}. ${c.name}${c.domain ? ` (${c.domain})` : ""} [${ci.titles.length} saved titles${ci.excerpt ? ", excerpt" : ""}] -> ${tags.join(", ") || "no tag (Not clear)"}`)
    console.log(`    why: ${r.why}`)
  })

  const pj = jobCost / Math.max(1, jobs.length), pc = compCost / Math.max(1, comps.length)
  const full = pj * untagged.jobs + pc * untagged.companies
  console.log(`\ncost: ${money(jobCost + compCost)} (jobs ${money(jobCost)}, companies ${money(compCost)}), failed ${failed}`)
  console.log(`full run at this rate: ${money(full)} standard, ${money(full / 2)} Batch API (${untagged.jobs} jobs + ${untagged.companies} companies)`)
  console.log(`nothing was written.`)
}

// ── full run (Batch API) ──────────────────────────────────────────────────────
type State = { jobsBatch?: string; jobsCost?: number; jobsDone?: boolean; companiesBatch?: string; companiesDone?: boolean }

async function waitFor(id: string) {
  for (;;) {
    const b = await client.messages.batches.retrieve(id)
    const c = b.request_counts
    console.log(`  ${new Date().toISOString().slice(11, 19)} batch ${id}: ${b.processing_status}, ${c.succeeded} done, ${c.errored} errored, ${c.processing} processing`)
    if (b.processing_status === "ended") return
    await new Promise((r) => setTimeout(r, 60_000))
  }
}

/** Rough worst case: every request pays the full instructions, no cache hits. */
async function estimate(system: string, users: string[], outTokens: number) {
  const { input_tokens } = await client.messages.countTokens({ model: TAG_MODEL, system, messages: [{ role: "user", content: "x" }] })
  const userTokens = users.reduce((s, u) => s + u.length / 3.5, 0)
  // +15% for the answer-format instructions the API adds, not counted here
  return (((input_tokens * users.length + userTokens) * 4 + outTokens * users.length * 20) / 1e6 / 2) * 1.15
}

async function fullRun(db: SupabaseClient, target: string) {
  const maxCost = Number(arg("--max-cost") ?? 20)
  const stateFile = `tests/intel/results/tag-backfill-${target}.json`
  mkdirSync("tests/intel/results", { recursive: true })
  const state: State = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : {}
  const save = () => writeFileSync(stateFile, JSON.stringify(state, null, 2))
  const { jobs, comps, jobIn, compIn, untagged } = await inputs(db, null, null)
  console.log(`[intel tag backfill] target=${target}, WRITE, ${TAG_MODEL}, Batch API, stop above ${money(maxCost)}`)
  console.log(`untagged now: ${untagged.jobs} saved jobs, ${untagged.companies} companies`)

  const estJobs = await estimate(JOB_SYSTEM, jobs.map((e) => jobParams(jobIn.get(e.id)!, "1h").messages[0].content as string), 150)
  const estComps = await estimate(COMPANY_SYSTEM, comps.map((c) => companyParams(compIn.get(c.id)!, "1h").messages[0].content as string), 60)
  console.log(`estimate with no cache hits (the most it can cost): jobs ${money(estJobs)}, companies ${money(estComps)}`)

  // jobs
  if (!state.jobsDone) {
    if (!state.jobsBatch) {
      if (estJobs > maxCost) { console.log(`STOP: the jobs alone could cost ${money(estJobs)}, over ${money(maxCost)}. Nothing sent.`); return }
      if (!jobs.length) { state.jobsDone = true; state.jobsCost = 0; save() }
      else {
        const b = await client.messages.batches.create({ requests: jobs.map((e) => ({ custom_id: e.id, params: jobParams(jobIn.get(e.id)!, "1h") })) })
        state.jobsBatch = b.id; save()
        console.log(`jobs batch sent: ${b.id} (${jobs.length} requests)`)
      }
    }
    if (state.jobsBatch && !state.jobsDone) {
      await waitFor(state.jobsBatch)
      const byId = new Map(jobs.map((e) => [e.id, e]))
      const at = new Date().toISOString()
      let cost = 0, tagged = 0, filled = 0, skipped = 0, failed = 0
      const results: { e: Ev; t: JobTag }[] = []
      for await (const r of await client.messages.batches.results(state.jobsBatch)) {
        if (r.result.type !== "succeeded") { failed++; continue }
        cost += usageCost(r.result.message.usage, true)
        const t = readAnswer(r.result.message, JobOut)
        const e = byId.get(r.custom_id)
        if ("error" in t || !e) { failed++; continue }
        results.push({ e, t })
      }
      await pool(results, 10, async ({ e, t }) => {
        const w = await writeJob(db, e, t, at)
        if (w.tagged) tagged++; else skipped++
        if (w.locationFilled) filled++
      })
      state.jobsCost = cost; state.jobsDone = true; save()
      console.log(`jobs: ${tagged} tagged, ${filled} locations filled from Claude's first city, ${skipped} already tagged (left alone), ${failed} failed (left untagged); cost ${money(cost)}`)
    }
  }

  // companies
  if (!state.companiesDone) {
    if (!state.companiesBatch) {
      const spent = state.jobsCost ?? 0
      if (spent + estComps > maxCost) { console.log(`STOP before companies: jobs cost ${money(spent)} + companies up to ${money(estComps)} is over ${money(maxCost)}. Ask Peri.`); return }
      if (!comps.length) { state.companiesDone = true; save() }
      else {
        const b = await client.messages.batches.create({ requests: comps.map((c) => ({ custom_id: c.id, params: companyParams(compIn.get(c.id)!, "1h") })) })
        state.companiesBatch = b.id; save()
        console.log(`companies batch sent: ${b.id} (${comps.length} requests)`)
      }
    }
    if (state.companiesBatch && !state.companiesDone) {
      await waitFor(state.companiesBatch)
      const byId = new Map(comps.map((c) => [c.id, c]))
      const at = new Date().toISOString()
      let cost = 0, tagged = 0, skipped = 0, failed = 0, notClear = 0
      const results: { c: Co; t: CompanyTag }[] = []
      for await (const r of await client.messages.batches.results(state.companiesBatch)) {
        if (r.result.type !== "succeeded") { failed++; continue }
        cost += usageCost(r.result.message.usage, true)
        const t = readAnswer(r.result.message, CompanyOut)
        const c = byId.get(r.custom_id)
        if ("error" in t || !c) { failed++; continue }
        results.push({ c, t })
      }
      await pool(results, 10, async ({ c, t }) => {
        if (!companyPatch(t, "").industry_tags.length) notClear++
        if (await writeCompany(db, c, t, at)) tagged++; else skipped++
      })
      state.companiesDone = true; save()
      console.log(`companies: ${tagged} tagged (${notClear} of them Not clear, stored as no tag), ${skipped} already set (left alone), ${failed} failed (left untagged); cost ${money(cost)}`)
      console.log(`total cost: ${money((state.jobsCost ?? 0) + cost)}`)
    }
  }
}

async function main() {
  const { db, target } = connect()
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("Set ANTHROPIC_API_KEY in the shell")
  if (process.argv.includes("--write")) await fullRun(db, target)
  else await dryRun(db, target)
}

main().catch((e) => { console.error(e); process.exit(1) })
