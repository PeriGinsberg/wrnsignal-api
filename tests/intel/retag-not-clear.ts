#!/usr/bin/env tsx
// tests/intel/retag-not-clear.ts
//
// Company Intel cleanup step 3: re-tag the shown companies tagged "Not clear"
// (industry_source 'claude', no industry tags) with the current company prompt
// (lib/intel/tagging.ts), through the Message Batches API.
//   A. companies with a website: the homepage's <title> and meta description
//      are fetched and given to the tagger;
//   B. companies with saved jobs: their titles and a description excerpt, as
//      the nightly tagger has them.
// Contact-only companies with no website are left alone.
//
// Steps (each writes only to tests/intel/results/, gitignored):
//   --step prepare   inputs + homepage fetches  -> retag-inputs.json
//   --step submit    one batch                  -> retag-batch.json
//   --step collect   waits, saves answers, cost -> retag-results.json; prints
//                    20 before/after examples and the new "Not clear" count
//   --write          after the OK: snapshot to retag-rollback-<time>.json,
//                    then writes the new tags (rows still "Not clear" only)
//   --rollback <file> puts the snapshotted tags back
//
//   ANTHROPIC_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY in the shell
//   NODE_OPTIONS=--use-system-ca npx tsx tests/intel/retag-not-clear.ts --target prod --step prepare

import { readFileSync, writeFileSync } from "node:fs"
import Anthropic from "@anthropic-ai/sdk"
import type { SupabaseClient } from "@supabase/supabase-js"
import { all } from "../../lib/intel/plan"
import { CompanyOut, companyParams, industryTags, loadDescriptions, usageCost, type CompanyInput } from "../../lib/intel/tagging"
import { arg, connect } from "./cli"

const DIR = "tests/intel/results"
type Co = { id: string; name: string; domain: string | null; industry_tags: string[] | null; industry_source: string | null; industry_tagged_at: string | null; merged_into_id: string | null; status: string }
type Item = { id: string; name: string; part: "A" | "B"; input: CompanyInput; fetch?: string }

const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&#0?39;|&apos;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&nbsp;/g, " ").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/\s+/g, " ").trim()
function meta(html: string, key: string): string | null {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (!new RegExp(`(name|property)\\s*=\\s*["']${key}["']`, "i").test(tag)) continue
    const m = tag.match(/content\s*=\s*"([^"]*)"|content\s*=\s*'([^']*)'/i)
    if (m) return decode(m[1] ?? m[2]).slice(0, 400) || null
  }
  return null
}
async function homepage(domain: string): Promise<{ title: string | null; description: string | null; note: string }> {
  const host = domain.replace(/^https?:\/\//, "").replace(/\/.*$/, "")
  for (const url of [`https://${host}`, `https://www.${host}`, `http://${host}`]) {
    try {
      const r = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(10000), headers: { "user-agent": "Mozilla/5.0 (compatible; company-directory-check)", accept: "text/html" } })
      if (!r.ok) continue
      const html = (await r.text()).slice(0, 400_000)
      const t = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
      const title = t ? decode(t[1]).slice(0, 200) || null : null
      const description = meta(html, "description") ?? meta(html, "og:description")
      if (title || description) return { title, description, note: `ok ${r.url}` }
    } catch { /* try the next form */ }
  }
  return { title: null, description: null, note: "no title or description" }
}
async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) await fn(items[i++]) }))
}

async function loadNotClear(db: SupabaseClient) {
  const cos = await all<Co>(db, "intel_companies", "id, name, domain, industry_tags, industry_source, industry_tagged_at, merged_into_id, status")
  const ev = await all<{ company_id: string; job_title: string | null; signal_application_id: string | null }>(db, "intel_job_evidence", "id, company_id, job_title, signal_application_id")
  const home = new Map(cos.filter((c) => c.merged_into_id).map((c) => [c.id, c.merged_into_id!]))
  const root = (id: string) => { let x = id; for (let i = 0; i < 10 && home.has(x); i++) x = home.get(x)!; return x }
  const shown = cos.filter((c) => !c.merged_into_id && c.status === "active")
  const notClear = shown.filter((c) => c.industry_source === "claude" && !(c.industry_tags ?? []).length)
  return { cos, shown, notClear, evOf: (id: string) => ev.filter((e) => root(e.company_id) === id) }
}

async function prepare(db: SupabaseClient) {
  const { notClear, evOf } = await loadNotClear(db)
  const items: Item[] = []
  const B = notClear.filter((c) => !c.domain && evOf(c.id).length)
  const desc = await loadDescriptions(db, B.flatMap((c) => evOf(c.id).map((e) => e.signal_application_id).filter((x): x is string => !!x)))
  for (const c of B) {
    const mine = evOf(c.id)
    const titles = [...new Set(mine.map((e) => e.job_title).filter((t): t is string => !!t))].slice(0, 5)
    const d = mine.map((e) => (e.signal_application_id ? desc.get(e.signal_application_id) : undefined)).find(Boolean)
    items.push({ id: c.id, name: c.name, part: "B", input: { name: c.name, domain: null, titles, excerpt: d ? d.slice(0, 1500) : null } })
  }
  const A = notClear.filter((c) => c.domain)
  await pool(A, 10, async (c) => {
    const mine = evOf(c.id)
    const titles = [...new Set(mine.map((e) => e.job_title).filter((t): t is string => !!t))].slice(0, 5)
    const h = await homepage(c.domain!)
    items.push({ id: c.id, name: c.name, part: "A", fetch: h.note, input: { name: c.name, domain: c.domain, titles, excerpt: null, homepage: h.title || h.description ? { title: h.title, description: h.description } : null } })
  })
  writeFileSync(`${DIR}/retag-inputs.json`, JSON.stringify(items, null, 2))
  const got = items.filter((i) => i.input.homepage).length
  console.log(`Not clear shown: ${notClear.length}. To re-tag: ${items.length} (A website ${A.length}, homepage read for ${got}; B saved jobs ${B.length}, with a description ${items.filter((i) => i.part === "B" && i.input.excerpt).length}). Left alone: ${notClear.length - items.length}`)
}

async function submit() {
  const items = JSON.parse(readFileSync(`${DIR}/retag-inputs.json`, "utf8")) as Item[]
  const b = await new Anthropic().messages.batches.create({ requests: items.map((i) => ({ custom_id: i.id, params: companyParams(i.input, "1h") })) })
  writeFileSync(`${DIR}/retag-batch.json`, JSON.stringify({ id: b.id, at: new Date().toISOString(), n: items.length }))
  console.log(`batch ${b.id}: ${items.length} requests`)
}

async function collect(db: SupabaseClient) {
  const client = new Anthropic()
  const { id } = JSON.parse(readFileSync(`${DIR}/retag-batch.json`, "utf8"))
  for (;;) {
    const b = await client.messages.batches.retrieve(id)
    console.log(`  ${new Date().toISOString().slice(11, 19)} ${id}: ${b.processing_status}, ${b.request_counts.succeeded} ok, ${b.request_counts.errored} errored, ${b.request_counts.processing} processing`)
    if (b.processing_status === "ended") break
    await new Promise((r) => setTimeout(r, 30000))
  }
  const items = new Map((JSON.parse(readFileSync(`${DIR}/retag-inputs.json`, "utf8")) as Item[]).map((i) => [i.id, i]))
  const out: Record<string, { tags: string[]; why: string } | { error: string }> = {}
  let cost = 0
  for await (const r of await client.messages.batches.results(id)) {
    if (r.result.type !== "succeeded") { out[r.custom_id] = { error: r.result.type }; continue }
    const m = r.result.message
    cost += usageCost(m.usage, true)
    const text = m.content.filter((b) => b.type === "text").map((b) => (b as Anthropic.TextBlock).text).join("")
    try { const p = CompanyOut.parse(JSON.parse(text)); out[r.custom_id] = { tags: industryTags(p), why: p.why } } catch { out[r.custom_id] = { error: m.stop_reason === "refusal" ? "refusal" : "unparsable" } }
  }
  writeFileSync(`${DIR}/retag-results.json`, JSON.stringify({ batch: id, cost, out }, null, 2))
  report(db, items, out, cost)
}

async function report(db: SupabaseClient, items: Map<string, Item>, out: Record<string, any>, cost: number) {
  const { notClear } = await loadNotClear(db)
  const res = [...items.values()].map((i) => ({ i, r: out[i.id] }))
  const tagged = res.filter((x) => x.r?.tags?.length), still = res.filter((x) => x.r && !x.r.error && !x.r.tags.length), err = res.filter((x) => !x.r || x.r.error)
  console.log(`\ncost: $${cost.toFixed(3)} (batch)`)
  console.log(`re-tagged ${res.length}: now tagged ${tagged.length} (A ${tagged.filter((x) => x.i.part === "A").length}, B ${tagged.filter((x) => x.i.part === "B").length}); still Not clear ${still.length}; failed ${err.length}`)
  console.log(`"Not clear" count: ${notClear.length} now -> ${notClear.length - tagged.length} after`)
  const line = (x: { i: Item; r: any }) => `  [${x.i.part}] ${x.i.name}${x.i.input.domain ? ` <${x.i.input.domain}>` : ""}: Not clear -> ${x.r.tags?.length ? x.r.tags.join(" + ") : "Not clear"}  (${x.r.why})`
  const pick = (xs: typeof res, n: number) => xs.filter((_, k) => k % Math.max(1, Math.floor(xs.length / n)) === 0).slice(0, n)
  console.log(`\nexamples, now tagged:`); for (const x of [...pick(tagged.filter((x) => x.i.part === "A"), 7), ...pick(tagged.filter((x) => x.i.part === "B"), 7)]) console.log(line(x))
  console.log(`examples, still Not clear:`); for (const x of [...pick(still.filter((x) => x.i.part === "A"), 3), ...pick(still.filter((x) => x.i.part === "B"), 3)]) console.log(line(x))
  for (const n of ["Citadel", "Cintas"]) { const x = res.find((y) => y.i.name.toLowerCase().startsWith(n.toLowerCase())); if (x) console.log(`check ${line(x)}`) }
  if (err.length) console.log(`failed: ${err.map((x) => x.i.name).join(", ")}`)
}

async function write(db: SupabaseClient) {
  const { out } = JSON.parse(readFileSync(`${DIR}/retag-results.json`, "utf8"))
  const ids = Object.keys(out).filter((id) => out[id].tags?.length)
  const { notClear } = await loadNotClear(db)
  const still = new Map(notClear.map((c) => [c.id, c]))
  const rows = ids.filter((id) => still.has(id)).map((id) => still.get(id)!)
  const file = `${DIR}/retag-rollback-${new Date().toISOString().replace(/[:.]/g, "-")}.json`
  writeFileSync(file, JSON.stringify(rows.map((c) => ({ id: c.id, industry_tags: c.industry_tags, industry_source: c.industry_source, industry_tagged_at: c.industry_tagged_at })), null, 2))
  console.log(`rollback snapshot: ${file} (${rows.length} companies; ${ids.length - rows.length} no longer Not clear, skipped)`)
  const at = new Date().toISOString()
  for (const c of rows) {
    const { error } = await db.from("intel_companies").update({ industry_tags: out[c.id].tags, industry_tagged_at: at }).eq("id", c.id).eq("industry_source", "claude")
    if (error) throw new Error(`${c.name}: ${error.message}`)
  }
  console.log(`"Not clear" count after: ${(await loadNotClear(db)).notClear.length}`)
}

async function rollback(db: SupabaseClient, file: string) {
  const rows = JSON.parse(readFileSync(file, "utf8"))
  for (const r of rows) { const { error } = await db.from("intel_companies").update({ industry_tags: r.industry_tags, industry_source: r.industry_source, industry_tagged_at: r.industry_tagged_at }).eq("id", r.id); if (error) throw new Error(error.message) }
  console.log(`rolled back ${rows.length} companies from ${file}`)
}

async function main() {
  const { db } = connect()
  if (arg("--rollback")) return rollback(db, arg("--rollback")!)
  if (process.argv.includes("--write")) return write(db)
  const step = arg("--step")
  if (step === "prepare") return prepare(db)
  if (step === "submit") return submit()
  if (step === "collect") return collect(db)
  throw new Error("--step prepare | submit | collect, or --write")
}
main().catch((e) => { console.error(e); process.exit(1) })
