// lib/intel/tagging.ts
//
// Claude tagging for Company Intel (docs/intel-tagging-plan.md): a role tag,
// the stated job cities and the work mode for each saved job
// (intel_job_evidence), and one or two industry tags for each company
// (intel_companies). The prompts are the ones the 50-row test passed with
// (tests/intel/tag-test.ts, 49 of 50 right, 2026-12-04). Used by the backfill
// (tests/intel/tag-backfill.ts) and, next, the nightly sync.

import type Anthropic from "@anthropic-ai/sdk"
import type { SupabaseClient } from "@supabase/supabase-js"
import { z } from "zod"
import { INDUSTRY_TAGS, MAX_INDUSTRY_TAGS, NOT_CLEAR, NO_ROLE_TAG, ROLE_TAGS, ROLE_TAG_NAMES } from "./roles"

export const TAG_MODEL = "claude-opus-5-5"
// $ per million tokens at standard price. The Batch API is half of each.
const PRICE = { in: 4, out: 20, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8 }

// ── prompts ───────────────────────────────────────────────────────────────────
export const JOB_SYSTEM = `You tag saved job postings for a career coaching firm's company database.

From the job title and the full job description, return:

1. role_tag: the ONE tag from the list below that best fits what this person would do day to day. Judge by the work, not the company's industry: a marketing coordinator at a hospital is Brand marketing, not a healthcare tag. Seniority (intern, co-op, entry level, full time) does not change the tag. If no tag fits, or the posting is too thin to tell, return "${NO_ROLE_TAG}".

Start from the job title. If the title names a specific role that matches one tag (for example "Direct Lending Specialist", "Brand Manager", "Recruiter"), use that tag. If the title is broad (for example "Marketing Coordinator", "Client Solutions", "Operations & Strategy") and the description clearly shows what the work is, tag by the description. If the title is unknown or generic ("Unknown Role", "Associate", "Analyst", "Intern") and the description does not clearly state the role, return "${NO_ROLE_TAG}".

${ROLE_TAGS.map((r) => `- ${r.tag}: ${r.scope}`).join("\n")}

2. cities: where this job is based, each as "City, ST" for the US (two-letter state) or "City, Country" elsewhere. Only a stated job location counts: a location line for this posting, or a sentence saying where this role works ("based in", "this role is located in", "work from our Chicago office"). These do NOT count: where the company is headquartered, a list of the company's offices, a pay or legal disclosure that names a city or state, and anything you know about the company. If the posting states several locations for this job, return all of them, in the order named. If no job location is stated, return an empty list.

3. work_mode: "remote", "hybrid" or "onsite" only when the description says so; otherwise "not stated".

4. why: at most 15 words, quoting or pointing to what decided the role tag and the cities.`

export const COMPANY_SYSTEM = `You tag companies for a career coaching firm's company database.

Given a company name, its website if known, job titles saved there and an excerpt from one of its job descriptions, return industry_tags: one tag, or two when the company clearly spans both, from this list. Tag the company's own business, not the roles: a bank hiring software engineers is Banking. If you cannot tell, return ["${NOT_CLEAR}"]. Use only the details given and what is widely known about this company. Do not guess from the name alone, and do not pick a closest fit: if no tag clearly fits, return ["${NOT_CLEAR}"].

${INDUSTRY_TAGS.map((t) => `- ${t}`).join("\n")}

Also return why: at most 15 words.`

export const JobOut = z.object({
  role_tag: z.enum([...ROLE_TAG_NAMES, NO_ROLE_TAG] as [string, ...string[]]),
  cities: z.array(z.string()),
  work_mode: z.enum(["remote", "hybrid", "onsite", "not stated"]),
  why: z.string(),
})
export const CompanyOut = z.object({
  industry_tags: z.array(z.enum([...INDUSTRY_TAGS, NOT_CLEAR] as unknown as [string, ...string[]])),
  why: z.string(),
})
export type JobTag = z.infer<typeof JobOut>
export type CompanyTag = z.infer<typeof CompanyOut>

// ── inputs ────────────────────────────────────────────────────────────────────
export type JobInput = { title: string | null; company: string | null; description: string | null }
export type CompanyInput = { name: string; domain: string | null; titles: string[]; excerpt: string | null }

export const jobUserText = (j: JobInput) =>
  `Job title: ${j.title ?? "(none)"}\nCompany: ${j.company ?? "(none)"}\n\n` +
  (j.description ? `Job description:\n${j.description}` : `No job description was saved. Tag the role from the title alone; cities empty unless the title names one.`)

export const companyUserText = (c: CompanyInput) =>
  `Company: ${c.name}\nWebsite: ${c.domain ?? "(unknown)"}\nSaved job titles: ${c.titles.join("; ") || "(none)"}\n\n` +
  `Excerpt from one job description:\n${c.excerpt ?? "(none)"}`

// The answer shapes as JSON schema, written out by hand: the SDK's
// zodOutputFormat (0.80) turns an enum into a description, which leaves the
// model free to answer outside the lists. Here the lists are real enums, so
// the API holds the answer to them. JobOut / CompanyOut still check it.
const str = { type: "string" }
const JOB_SCHEMA = {
  type: "object",
  properties: {
    role_tag: { type: "string", enum: [...ROLE_TAG_NAMES, NO_ROLE_TAG] },
    cities: { type: "array", items: str },
    work_mode: { type: "string", enum: ["remote", "hybrid", "onsite", "not stated"] },
    why: str,
  },
  required: ["role_tag", "cities", "work_mode", "why"],
  additionalProperties: false,
}
const COMPANY_SCHEMA = {
  type: "object",
  properties: {
    industry_tags: { type: "array", items: { type: "string", enum: [...INDUSTRY_TAGS, NOT_CLEAR] } },
    why: str,
  },
  required: ["industry_tags", "why"],
  additionalProperties: false,
}

/**
 * Request body for one tagging call. ttl "1h" for the Batch API, where
 * requests run over a longer window and the cached instructions must last.
 */
function params(system: string, user: string, schema: object, ttl: "5m" | "1h"): Anthropic.MessageCreateParamsNonStreaming {
  return {
    model: TAG_MODEL,
    max_tokens: 4000,
    system: [{ type: "text", text: system, cache_control: { type: "ephemeral", ttl } }],
    messages: [{ role: "user", content: user }],
    output_config: { effort: "low", format: { type: "json_schema", schema } },
  } as Anthropic.MessageCreateParamsNonStreaming
}
export const jobParams = (j: JobInput, ttl: "5m" | "1h") => params(JOB_SYSTEM, jobUserText(j), JOB_SCHEMA, ttl)
export const companyParams = (c: CompanyInput, ttl: "5m" | "1h") => params(COMPANY_SYSTEM, companyUserText(c), COMPANY_SCHEMA, ttl)

/** The parsed answer from a finished message, or why there is none. */
export function readAnswer<T>(msg: Anthropic.Message, schema: z.ZodType<T>): T | { error: string } {
  if (msg.stop_reason === "refusal") return { error: "refusal" }
  const text = msg.content.filter((b) => b.type === "text").map((b) => (b as Anthropic.TextBlock).text).join("")
  try {
    const r = schema.safeParse(JSON.parse(text))
    return r.success ? r.data : { error: `bad answer: ${text.slice(0, 200)}` }
  } catch {
    return { error: `no JSON (${msg.stop_reason})` }
  }
}

/** Dollars for one call's usage; batch halves every price. */
export function usageCost(u: Anthropic.Usage, batch: boolean): number {
  const anyU = u as any
  const w1h = anyU.cache_creation?.ephemeral_1h_input_tokens ?? 0
  const w5m = (u.cache_creation_input_tokens ?? 0) - w1h
  const d = (u.input_tokens * PRICE.in + u.output_tokens * PRICE.out + (u.cache_read_input_tokens ?? 0) * PRICE.cacheRead +
    w5m * PRICE.cacheWrite5m + w1h * PRICE.cacheWrite1h) / 1e6
  return batch ? d / 2 : d
}

// ── what gets written ─────────────────────────────────────────────────────────
/** The new columns for one saved job. */
export const jobPatch = (t: JobTag, at: string) => ({
  role_tag: t.role_tag,
  ai_cities: t.cities.map((c) => c.trim()).filter(Boolean),
  work_mode: t.work_mode,
  tagged_by: TAG_MODEL,
  tagged_at: at,
})

/** One or two industry tags; "Not clear" alone is stored as no tags. */
export function industryTags(t: CompanyTag): string[] {
  const real = [...new Set(t.industry_tags.filter((x) => x !== NOT_CLEAR))]
  return real.slice(0, MAX_INDUSTRY_TAGS)
}
export const companyPatch = (t: CompanyTag, at: string) => ({
  industry_tags: industryTags(t),
  industry_source: "claude" as const,
  industry_tagged_at: at,
})

// ── descriptions ──────────────────────────────────────────────────────────────
const chunks = <T,>(xs: T[], n = 100) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n))
const usable = (d: string | null | undefined) => (d && d.trim().length >= 200 ? d.trim() : null)

/**
 * Full job description per saved job (signal_application_id): the JobFit run
 * the saved job names, else the latest run for that application. A saved job
 * deleted since keeps its runs, so this still finds most of them.
 */
export async function loadDescriptions(db: SupabaseClient, appIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const runOf = new Map<string, string>()
  for (const c of chunks(appIds)) {
    const { data, error } = await db.from("signal_applications").select("id, jobfit_run_id").in("id", c)
    if (error) throw new Error(`signal_applications: ${error.message}`)
    for (const a of data ?? []) if (a.jobfit_run_id) runOf.set(a.id, a.jobfit_run_id)
  }
  const appOfRun = new Map([...runOf].map(([a, r]) => [r, a]))
  for (const c of chunks([...appOfRun.keys()])) {
    const { data, error } = await db.from("jobfit_runs").select("id, job_description").in("id", c)
    if (error) throw new Error(`jobfit_runs: ${error.message}`)
    for (const r of data ?? []) { const d = usable(r.job_description); if (d) out.set(appOfRun.get(r.id)!, d) }
  }
  for (const c of chunks(appIds.filter((a) => !out.has(a)))) {
    const { data, error } = await db.from("jobfit_runs").select("application_id, job_description").in("application_id", c).order("created_at", { ascending: false })
    if (error) throw new Error(`jobfit_runs: ${error.message}`)
    for (const r of data ?? []) { const d = usable(r.job_description); if (d && !out.has(r.application_id)) out.set(r.application_id, d) }
  }
  return out
}
