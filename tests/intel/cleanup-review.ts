#!/usr/bin/env tsx
// tests/intel/cleanup-review.ts
//
// Company Intel cleanup step 1: review lists only. READS prod, WRITES NOTHING
// to the database. Two Batch API jobs on Claude Opus 5.5:
//   A. bad names: re-read the hiring company from each job's description
//   B. duplicates: label candidate pairs "same" / "brand of" / "different"
// Candidate pairs come from three tests: same name once legal words are
// dropped, same website domain, one name a prefix of the other.
//
//   --step submit   build inputs from prod, send both batches (ids kept in
//                   tests/intel/results/cleanup-review-state.json)
//   --step collect  wait for both, read results, write
//                   tests/intel/results/cleanup-review.json and print the cost
//
//   ANTHROPIC_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY in the shell
//   npx tsx tests/intel/cleanup-review.ts --target prod --step submit

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import Anthropic from "@anthropic-ai/sdk"
import type { SupabaseClient } from "@supabase/supabase-js"
import { TAG_MODEL, usageCost } from "../../lib/intel/tagging"
import { arg, connect } from "./cli"

const DIR = "tests/intel/results"
const STATE = `${DIR}/cleanup-review-state.json`
const client = new Anthropic()

// The bad names found in the 2026-12-05 audit (companies with saved jobs).
const BAD_NAMES = [
  "(Unknown Company)", "Confidential", "Company ABC", "ABC Company", "Company Z", "TBD investors",
  "Available Position (Company name withheld)", "Well-known fast food brand (Miami-based)",
  "Data and AI Sector (name TBD)", "Replit (or AI consulting firm - company name not explicitly stated)",
  "Job title: Chief of Staff", "General Summary", "Year of Professional Design Experience: 0-3",
  "Client Location:  New York, NY", "Req #5404", "Nomad, be prepared to learn Marketo, Hubspot, Pardot",
  "The Commercial Real Estate business. The program", "Commercial Property Analyst/Associate",
  "Our Full-Time Analyst Program", "Social and Influencer Intern", "Brand Marketing", "Clerical",
  "International", "New York", "Ggg", "CI", "Commerce",
  "HiringCafe: Job Search Engine", "Avenuezcareers", "Leapfrogcareers", "careermine.com",
  "*US AMR-Jones Lang LaSalle Americas, Inc.",
]

const STOP = new Set(["inc", "incorporated", "llc", "ltd", "limited", "corp", "corporation", "company", "co", "plc", "lp", "llp",
  "na", "n", "a", "the", "and", "group", "holdings", "holding", "usa", "us", "america", "americas", "international", "intl",
  "global", "services", "partners"])
const key = (n: string) => n.toLowerCase().replace(/&/g, " and ").replace(/['’.]/g, "").replace(/[^a-z0-9]+/g, " ")
  .split(" ").filter((w) => w && !STOP.has(w)).join("")

type Co = { id: string; name: string; domain: string | null; board_source: string | null; board_slug: string | null; industry_tags: string[] | null }
type Ev = { id: string; company_id: string; signal_application_id: string | null; job_title: string | null; location: string | null }

async function all<T>(db: SupabaseClient, t: string, cols: string): Promise<T[]> {
  const out: T[] = []
  for (let f = 0; ; f += 1000) {
    const { data, error } = await db.from(t).select(cols).order("id").range(f, f + 999)
    if (error) throw new Error(`${t}: ${error.message}`)
    out.push(...(data as T[]))
    if (data.length < 1000) return out
  }
}
const chunks = <T,>(xs: T[], n = 50) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n))

// ── prompts ───────────────────────────────────────────────────────────────────
const NAME_SYSTEM = `You fix company names in a career coaching firm's company database. Each saved job was stored under a wrong company name: a placeholder, a piece of the job description, a job site, or a legal-entity string.

From the posting, give the company that is hiring, written the way people say it (e.g. "JLL", not "*US AMR-Jones Lang LaSalle Americas, Inc."; "Avenue Z", not "Avenuezcareers"). Drop legal words like Inc. or LLC unless they are part of how the company is known.
- A job site (LinkedIn, Indeed, Handshake, HiringCafe) is never the company. Look for the employer in the description or the link.
- If a staffing or recruiting agency posted it and the client is not named, give the agency.
- If the posting does not name the company and nothing in the link or text identifies it, answer "" with confidence "not stated". Never guess from the industry or the location.
- If the company appears in the existing-names list given with the job, use that exact spelling.
confidence: "stated" when the posting or link names it, "inferred" when it follows clearly from something specific (a product, a brand, an address), "not stated" otherwise.
note: one short sentence on where you found it.`

const NAME_SCHEMA = {
  type: "object", additionalProperties: false, required: ["company", "confidence", "note"],
  properties: { company: { type: "string" }, confidence: { type: "string", enum: ["stated", "inferred", "not stated"] }, note: { type: "string" } },
}

const PAIR_SYSTEM = `You find duplicate companies in a career coaching firm's company database. You get two company records, A and B, with what is known about each: name, website, job board, industry, and a few saved job titles.

label:
- "same": the same employer under two spellings (e.g. "Celsius" and "Celsius Holdings, Inc."; "Este Lauder" and "The Estée Lauder Companies Inc."). A subsidiary's legal entity that is just the company itself (e.g. "Amazon.com Services LLC" and "Amazon") is "same".
- "brand of": one is a distinct brand, division or subsidiary that people job-hunt for separately, owned by the other (e.g. "Amazon MGM Studios" under "Amazon", "Deloitte Digital" under "Deloitte", "Hilton Grand Vacations" under "Hilton").
- "different": unrelated companies that only share a word (e.g. "New York" and "New York Yankees"; "Intel" and "IntelePeer"; "CLEAR" and "Clear Street"), or you cannot tell they are related.
When unsure between "same" and "different", choose "different".

keep: for "same", the name to keep, written the way people say it, without legal words unless they are part of how the company is known. Usually one of the two names; write a better one only if both are poor (e.g. typo). For "brand of", the parent's name. For "different", "".
parent: "A" or "B" for "brand of" (which one is the parent), "" otherwise.
reason: one short sentence.`

const PAIR_SCHEMA = {
  type: "object", additionalProperties: false, required: ["label", "keep", "parent", "reason"],
  properties: {
    label: { type: "string", enum: ["same", "brand of", "different"] }, keep: { type: "string" },
    parent: { type: "string", enum: ["A", "B", ""] }, reason: { type: "string" },
  },
}

const req = (system: string, user: string, schema: object): Anthropic.MessageCreateParamsNonStreaming => ({
  model: TAG_MODEL,
  max_tokens: 4000,
  system: [{ type: "text", text: system, cache_control: { type: "ephemeral", ttl: "1h" } }],
  messages: [{ role: "user", content: user }],
  output_config: { effort: "low", format: { type: "json_schema", schema } },
} as Anthropic.MessageCreateParamsNonStreaming)

// ── inputs ────────────────────────────────────────────────────────────────────
async function build(db: SupabaseClient) {
  const cos = await all<Co>(db, "intel_companies", "id, name, domain, board_source, board_slug, industry_tags")
  const ev = await all<Ev>(db, "intel_job_evidence", "id, company_id, signal_application_id, job_title, location")
  const ct = await all<{ company_id: string | null }>(db, "intel_contacts", "company_id")
  const byId = new Map(cos.map((c) => [c.id, c]))
  const evOf = new Map<string, Ev[]>()
  for (const e of ev) (evOf.get(e.company_id) ?? evOf.set(e.company_id, []).get(e.company_id)!).push(e)
  const ctOf = new Map<string, number>()
  for (const c of ct) if (c.company_id) ctOf.set(c.company_id, (ctOf.get(c.company_id) ?? 0) + 1)

  // A. bad-name jobs with their description and link
  const badCos = cos.filter((c) => BAD_NAMES.includes(c.name))
  const missing = BAD_NAMES.filter((n) => !badCos.some((c) => c.name === n))
  if (missing.length) console.log("bad names not found (skipped):", missing)
  const badEv = badCos.flatMap((c) => evOf.get(c.id) ?? [])
  const app = new Map<string, { job_url: string | null; jobfit_run_id: string | null }>()
  for (const c of chunks(badEv.map((e) => e.signal_application_id).filter(Boolean) as string[])) {
    const { data, error } = await db.from("signal_applications").select("id, job_url, jobfit_run_id").in("id", c)
    if (error) throw new Error(`signal_applications: ${error.message}`)
    for (const a of data) app.set(a.id, a)
  }
  const desc = new Map<string, string>()
  const runs = [...app].filter(([, a]) => a.jobfit_run_id)
  for (const c of chunks(runs)) {
    const { data, error } = await db.from("jobfit_runs").select("id, job_description").in("id", c.map(([, a]) => a.jobfit_run_id!))
    if (error) throw new Error(`jobfit_runs: ${error.message}`)
    const m = new Map(data.map((r) => [r.id, (r.job_description ?? "").trim()]))
    for (const [id, a] of c) desc.set(id, m.get(a.jobfit_run_id!) ?? "")
  }
  for (const c of chunks(badEv.map((e) => e.signal_application_id!).filter((a) => a && !(desc.get(a) ?? "").length))) {
    const { data, error } = await db.from("jobfit_runs").select("application_id, job_description").in("application_id", c).order("created_at", { ascending: false })
    if (error) throw new Error(`jobfit_runs: ${error.message}`)
    for (const r of data) if (!desc.get(r.application_id) && (r.job_description ?? "").trim()) desc.set(r.application_id, r.job_description.trim())
  }
  const existing = cos.filter((c) => !BAD_NAMES.includes(c.name)).map((c) => c.name)
  const nameJobs = badEv.map((e) => {
    const a = e.signal_application_id ? app.get(e.signal_application_id) : undefined
    const d = e.signal_application_id ? desc.get(e.signal_application_id) ?? "" : ""
    return { id: e.id, company_id: e.company_id, current: byId.get(e.company_id)!.name, title: e.job_title, location: e.location, url: a?.job_url ?? null, hasDesc: d.length >= 200, desc: d }
  })

  // B. candidate pairs from the three tests
  const pairs = new Map<string, { a: string; b: string; tests: Set<string> }>()
  const add = (x: Co, y: Co, t: string) => {
    if (x.id === y.id) return
    const [a, b] = [x, y].sort((p, q) => p.name.localeCompare(q.name))
    const k = `${a.id}|${b.id}`
    ;(pairs.get(k) ?? pairs.set(k, { a: a.id, b: b.id, tests: new Set() }).get(k)!).tests.add(t)
  }
  const groups = new Map<string, Co[]>()
  for (const c of cos) { const k = key(c.name); if (k) (groups.get(k) ?? groups.set(k, []).get(k)!).push(c) }
  for (const g of groups.values()) for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) add(g[i], g[j], "name")
  const dom = new Map<string, Co[]>()
  for (const c of cos) if (c.domain) { const d = c.domain.toLowerCase().replace(/^www\./, ""); (dom.get(d) ?? dom.set(d, []).get(d)!).push(c) }
  for (const g of dom.values()) for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) add(g[i], g[j], "domain")
  const keys = [...groups.keys()].filter((k) => k.length >= 5).sort()
  for (let i = 0; i < keys.length; i++)
    for (let j = i + 1; j < keys.length && keys[j].startsWith(keys[i]); j++)
      for (const x of groups.get(keys[i])!) for (const y of groups.get(keys[j])!) add(x, y, "prefix")

  const card = (c: Co) => {
    const jobs = evOf.get(c.id) ?? []
    const titles = [...new Set(jobs.map((e) => `${e.job_title ?? "?"}${e.location ? ` (${e.location})` : ""}`))].slice(0, 4)
    return [`name: ${c.name}`, `website: ${c.domain ?? "unknown"}`, `job board: ${c.board_slug ? `${c.board_source}/${c.board_slug}` : "none"}`,
      `industry: ${(c.industry_tags ?? []).join(", ") || "not tagged"}`, `saved jobs: ${jobs.length}${titles.length ? ` — ${titles.join("; ")}` : ""}`,
      `contacts: ${ctOf.get(c.id) ?? 0}`].join("\n")
  }
  const pairList = [...pairs.values()].map((p, i) => {
    const a = byId.get(p.a)!, b = byId.get(p.b)!
    return { id: `p${i}`, a: p.a, b: p.b, aName: a.name, bName: b.name, aJobs: (evOf.get(p.a) ?? []).length, bJobs: (evOf.get(p.b) ?? []).length,
      aContacts: ctOf.get(p.a) ?? 0, bContacts: ctOf.get(p.b) ?? 0, tests: [...p.tests].join("+"), user: `A\n${card(a)}\n\nB\n${card(b)}` }
  })
  return { nameJobs, pairList, existing }
}

const nameUser = (j: { current: string; title: string | null; location: string | null; url: string | null; desc: string }, existing: string[]) =>
  [`Stored company name: ${j.current}`, `Job title: ${j.title ?? "unknown"}`, `Location: ${j.location ?? "unknown"}`, `Link: ${j.url ?? "none"}`,
    `Description:\n${j.desc || "(none saved)"}`, ``,
    `Existing company names that look related (use the exact spelling if one is the employer): ${related(j, existing).join(" | ") || "none"}`].join("\n")

/** Existing names sharing a meaningful word with the title, link or description, at most 40. */
function related(j: { title: string | null; url: string | null; desc: string }, existing: string[]) {
  const text = `${j.title ?? ""} ${j.url ?? ""} ${j.desc}`.toLowerCase()
  return existing.filter((n) => { const k = key(n); return k.length >= 4 && text.replace(/[^a-z0-9]/g, "").includes(k) }).slice(0, 40)
}

// ── steps ─────────────────────────────────────────────────────────────────────
type State = { nameBatch?: string; pairBatch?: string; inputsFile?: string }

async function submit(db: SupabaseClient) {
  mkdirSync(DIR, { recursive: true })
  if (existsSync(STATE)) throw new Error(`${STATE} exists: batches already sent. Run --step collect, or delete it to send again.`)
  const { nameJobs, pairList, existing } = await build(db)
  console.log(`bad-name jobs: ${nameJobs.length} across ${new Set(nameJobs.map((j) => j.company_id)).size} companies (${nameJobs.filter((j) => j.hasDesc).length} with a description)`)
  console.log(`candidate pairs: ${pairList.length} (name ${pairList.filter((p) => p.tests.includes("name")).length}, domain ${pairList.filter((p) => p.tests.includes("domain")).length}, prefix ${pairList.filter((p) => p.tests.includes("prefix")).length})`)
  if (process.argv.includes("--dry")) {
    const tokens = await client.messages.countTokens({ model: TAG_MODEL, system: PAIR_SYSTEM, messages: [{ role: "user", content: pairList[0].user }] })
    console.log(`dry run: one pair request ~${tokens.input_tokens} input tokens. Sample bad-name prompt:\n${nameUser(nameJobs[0], existing).slice(0, 1500)}`)
    return
  }
  const inputsFile = `${DIR}/cleanup-review-inputs.json`
  writeFileSync(inputsFile, JSON.stringify({ nameJobs: nameJobs.map(({ desc, ...j }) => j), pairList: pairList.map(({ user, ...p }) => p) }, null, 2))
  const nb = await client.messages.batches.create({ requests: nameJobs.map((j) => ({ custom_id: j.id, params: req(NAME_SYSTEM, nameUser(j, existing), NAME_SCHEMA) })) })
  const state: State = { nameBatch: nb.id, inputsFile }
  writeFileSync(STATE, JSON.stringify(state, null, 2))
  const pb = await client.messages.batches.create({ requests: pairList.map((p) => ({ custom_id: p.id, params: req(PAIR_SYSTEM, p.user, PAIR_SCHEMA) })) })
  state.pairBatch = pb.id
  writeFileSync(STATE, JSON.stringify(state, null, 2))
  console.log(`sent: names ${nb.id}, pairs ${pb.id}. Nothing was written to the database.`)
}

async function waitFor(id: string) {
  for (;;) {
    const b = await client.messages.batches.retrieve(id)
    const c = b.request_counts
    console.log(`  ${new Date().toISOString().slice(11, 19)} ${id}: ${b.processing_status}, ${c.succeeded} ok, ${c.errored} errored, ${c.processing} processing`)
    if (b.processing_status === "ended") return
    await new Promise((r) => setTimeout(r, 60_000))
  }
}

async function results(id: string) {
  const out = new Map<string, unknown>()
  let cost = 0, failed = 0
  for await (const r of await client.messages.batches.results(id)) {
    if (r.result.type !== "succeeded") { failed++; out.set(r.custom_id, { error: r.result.type }); continue }
    const m = r.result.message
    cost += usageCost(m.usage, true)
    const text = m.content.filter((b) => b.type === "text").map((b) => (b as Anthropic.TextBlock).text).join("")
    try { out.set(r.custom_id, m.stop_reason === "refusal" ? { error: "refusal" } : JSON.parse(text)) } catch { failed++; out.set(r.custom_id, { error: "unparsable" }) }
  }
  return { out, cost, failed }
}

async function collect() {
  const state: State = JSON.parse(readFileSync(STATE, "utf8"))
  const inputs = JSON.parse(readFileSync(state.inputsFile!, "utf8"))
  await waitFor(state.nameBatch!)
  await waitFor(state.pairBatch!)
  const n = await results(state.nameBatch!), p = await results(state.pairBatch!)
  const nameJobs = inputs.nameJobs.map((j: { id: string }) => ({ ...j, answer: n.out.get(j.id) }))
  const pairs = inputs.pairList.map((x: { id: string }) => ({ ...x, answer: p.out.get(x.id) }))
  writeFileSync(`${DIR}/cleanup-review.json`, JSON.stringify({ cost: { names: n.cost, pairs: p.cost }, failed: { names: n.failed, pairs: p.failed }, nameJobs, pairs }, null, 2))
  console.log(`cost: names $${n.cost.toFixed(4)} (${nameJobs.length} calls, ${n.failed} failed), pairs $${p.cost.toFixed(4)} (${pairs.length} calls, ${p.failed} failed), total $${(n.cost + p.cost).toFixed(4)} at Batch API prices`)
  console.log(`wrote ${DIR}/cleanup-review.json. Nothing was written to the database.`)
}

async function main() {
  const step = arg("--step")
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("Set ANTHROPIC_API_KEY in the shell")
  if (step === "submit") await submit(connect().db)
  else if (step === "collect") await collect()
  else throw new Error("Pass --step submit or --step collect")
}

main().catch((e) => { console.error(e); process.exit(1) })
