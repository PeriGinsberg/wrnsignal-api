#!/usr/bin/env tsx
// tests/intel/fill-board-jobs.ts
//
// Company Intel cleanup steps 4 and 5. With no mode: a DRY RUN (no writes).
//
// Step 4: a location for evidence rows that have none. First place found wins:
//   A  the saved job's own link, read from its board's API (Greenhouse, Lever,
//      Ashby, SmartRecruiters, Workday)
//   B  a postings row whose apply_url is the saved link (idx_postings_apply_url)
//   C  the company's board, searched for the saved title (exact title match)
//   D  postings with the same title at the same company (company name, an
//      alias, or the company's Greenhouse/SmartRecruiters board slug)
// Places are written "City, ST" where they can be read (cityST in
// lib/intel/regions.ts). When matches disagree on the place, the row is left
// empty. No Claude calls.
//
// Step 5: title-only rows (no usable JobFit description). The description is
// read the same way (A, then C); the rest would get the "title only" label.
// The re-tag itself (Claude) is a later --step, after the OK.
//
// The dry run writes only tests/intel/results/fill-board-jobs-plan.json (gitignored).
//   --write-locations <plan>  snapshot to results/fill-locations-rollback-<time>.json,
//                             then set location on the plan's rows that are still empty
//   --rollback-locations <snapshot>  empties them again, only where the location
//                             is still the one this script wrote
//
// Step 5:
//   --retag <plan>            Claude re-tags the plan's rows that now have a board
//                             description (ANTHROPIC_API_KEY in the shell); saves
//                             results/retag-results.json and prints before/after. No writes.
//   --retag-write <results>   snapshot to results/retag-rollback-<time>.json, then
//                             writes the new tags (and an empty location from the first city)
//   --rollback-retag <snapshot>  puts the snapshotted tags back
//   --write-board-descriptions <plan>  needs 20261218: stores the board description
//                             on the plan's rows (only where none is stored)
//   --clear-tags <plan>       snapshot to results/retag-rollback-<time>.json, then
//                             empties the tags of the rows with a stored board
//                             description, so the nightly sync re-tags them from it
//                             (undo: --rollback-retag <snapshot>)
//   --write-title-only <plan> needs 20261217: title_only true for rows with no
//                             description (JobFit's or a re-tag's), false for the
//                             rest; only rows where it is still NULL
//
//   NODE_OPTIONS=--use-system-ca npx tsx tests/intel/fill-board-jobs.ts --target prod [mode]

import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import type { SupabaseClient } from "@supabase/supabase-js"
import { cityST } from "../../lib/intel/regions"
import { all } from "../../lib/intel/plan"
import Anthropic from "@anthropic-ai/sdk"
import { JobOut, TAG_MODEL, jobParams, jobPatch, loadDescriptions, readAnswer, usageCost, type JobTag } from "../../lib/intel/tagging"
import { boardMatches, jobFromLink, parseJobLink, place, titleKey, type BoardJob, type BoardSource } from "../../lib/intel/jobBoards"
import { boardFromApplyUrl, type WorkdayBoard } from "../../lib/ingest/workday"
import { arg, connect } from "./cli"

type Ev = { id: string; company_id: string; signal_application_id: string | null; job_title: string | null; company_name: string | null; location: string | null }
type Co = { id: string; name: string; board_source: string | null; board_slug: string | null; merged_into_id: string | null }
type Found = { location?: string; locSource?: "A" | "B" | "C" | "D"; description?: string; descSource?: "A" | "C"; descUrl?: string; note?: string }

const READABLE = new Set(["greenhouse", "lever", "ashby", "smartrecruiters", "workday"])
const blank = (s: string | null | undefined) => !s || !s.trim()
const placeKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
const coKey = (s: string | null | undefined) =>
  titleKey(s).replace(/\b(the|inc|incorporated|llc|ltd|limited|corp|corporation|co|company|plc|group|holdings|lp|llp)\b/g, " ").replace(/\s+/g, " ").trim()
const host = (u: string | null) => { try { return new URL(u!).hostname.replace(/^www\./, "") } catch { return "(no link)" } }

function urlVariants(raw: string): string[] {
  let u: URL
  try { u = new URL(raw.trim()) } catch { return [] }
  if (!/^https?:$/.test(u.protocol) || raw.length > 500) return []
  const out = new Set<string>([raw.trim()])
  const h = u.hostname.replace(/^www\./, "")
  for (const proto of ["https:", "http:"]) for (const hh of [h, `www.${h}`]) for (const q of [u.search, ""]) for (const slash of ["", "/"]) {
    const p = u.pathname.replace(/\/+$/, "") + slash
    out.add(`${proto}//${hh}${p}${q}`)
  }
  return [...out]
}

/** One place when every match agrees, else null. */
function agreed(places: (string | null)[]): string | null | "conflict" {
  const real = places.filter((p): p is string => !blank(p))
  if (!real.length) return null
  const st = real.map((p) => cityST(p)!)
  return new Set(st.map(placeKey)).size === 1 ? st[0] : "conflict"
}

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) await fn(items[i++]) }))
}

const blankOr = "location.is.null,location.eq."

async function writeLocations(db: SupabaseClient, target: string, file: string) {
  const plan = JSON.parse(readFileSync(file, "utf8"))
  if (plan.target !== target) throw new Error(`plan is for ${plan.target}, not ${target}`)
  const rows: { id: string; location: string }[] = plan.locations
  const ids = rows.map((r) => r.id)
  const snap: { id: string; location: string | null }[] = []
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await db.from("intel_job_evidence").select("id, location").in("id", ids.slice(i, i + 150))
    if (error) throw new Error(error.message)
    snap.push(...(data ?? []))
  }
  if (snap.length !== ids.length) throw new Error(`snapshot found ${snap.length} of ${ids.length} rows; nothing written`)
  const at = new Date().toISOString().replace(/[:.]/g, "-")
  const out = `tests/intel/results/fill-locations-rollback-${at}.json`
  writeFileSync(out, JSON.stringify({ target, plan: file, rows: snap.map((s) => ({ ...s, wrote: rows.find((r) => r.id === s.id)!.location })) }, null, 1))
  console.log(`snapshot: ${out} (${snap.length} rows, ${snap.filter((s) => !blank(s.location)).length} already have a location and will be skipped)`)
  let wrote = 0
  for (const r of rows) {
    const { data, error } = await db.from("intel_job_evidence").update({ location: r.location }).eq("id", r.id).or(blankOr).select("id")
    if (error) throw new Error(`${r.id}: ${error.message} (after ${wrote} written; roll back with the snapshot)`)
    wrote += data?.length ?? 0
  }
  console.log(`written: ${wrote} of ${rows.length}`)
}

async function rollbackLocations(db: SupabaseClient, target: string, file: string) {
  const snap = JSON.parse(readFileSync(file, "utf8"))
  if (snap.target !== target) throw new Error(`snapshot is for ${snap.target}, not ${target}`)
  let back = 0
  for (const r of snap.rows as { id: string; location: string | null; wrote: string }[]) {
    if (!blank(r.location)) continue
    const { data, error } = await db.from("intel_job_evidence").update({ location: r.location }).eq("id", r.id).eq("location", r.wrote).select("id")
    if (error) throw new Error(`${r.id}: ${error.message}`)
    back += data?.length ?? 0
  }
  console.log(`rolled back: ${back}`)
}

const TAG_COLS = "id, job_title, company_name, location, role_tag, ai_cities, work_mode, tagged_by, tagged_at"
type Tagged = { id: string; job_title: string | null; company_name: string | null; location: string | null; role_tag: string | null; ai_cities: string[] | null; work_mode: string | null; tagged_by: string | null; tagged_at: string | null }

async function retag(db: SupabaseClient, target: string, file: string) {
  const plan = JSON.parse(readFileSync(file, "utf8"))
  if (plan.target !== target) throw new Error(`plan is for ${plan.target}, not ${target}`)
  const items: { id: string; description: string; url: string }[] = plan.descriptions
  const { data: rows, error } = await db.from("intel_job_evidence").select(TAG_COLS).in("id", items.map((i) => i.id))
  if (error) throw new Error(error.message)
  const client = new Anthropic({ timeout: 120_000, maxRetries: 2 })
  let cost = 0
  const results: { before: Tagged; after: JobTag | null; error?: string; url: string }[] = []
  for (const it of items) {
    const before = (rows as Tagged[]).find((r) => r.id === it.id)!
    const msg = await client.messages.create(jobParams({ title: before.job_title, company: before.company_name, description: it.description }, "5m"))
    cost += usageCost(msg.usage as any, false)
    const a = readAnswer(msg, JobOut)
    results.push("error" in a ? { before, after: null, error: a.error, url: it.url } : { before, after: a, url: it.url })
  }
  writeFileSync("tests/intel/results/retag-results.json", JSON.stringify({ target, at: new Date().toISOString(), model: TAG_MODEL, cost_usd: cost, results }, null, 1))
  results.forEach((r, i) => {
    const b = r.before
    console.log(`${String(i + 1).padStart(2)}. ${b.job_title} at ${b.company_name}`)
    console.log(`    before: ${b.role_tag} | ${(b.ai_cities ?? []).join("; ") || "no cities"} | ${b.work_mode} | location ${b.location || "empty"}`)
    console.log(r.after ? `    after:  ${r.after.role_tag} | ${r.after.cities.join("; ") || "no cities"} | ${r.after.work_mode}   (${r.after.why})` : `    FAILED: ${r.error}, stays as it is`)
  })
  console.log(`\ncost: $${cost.toFixed(3)}; saved tests/intel/results/retag-results.json; nothing written`)
}

async function retagWrite(db: SupabaseClient, target: string, file: string) {
  const res = JSON.parse(readFileSync(file, "utf8"))
  if (res.target !== target) throw new Error(`results are for ${res.target}, not ${target}`)
  const ok = (res.results as { before: Tagged; after: JobTag | null }[]).filter((r) => r.after)
  const { data: now, error } = await db.from("intel_job_evidence").select(TAG_COLS).in("id", ok.map((r) => r.before.id))
  if (error) throw new Error(error.message)
  const out = `tests/intel/results/retag-rollback-${new Date().toISOString().replace(/[:.]/g, "-")}.json`
  writeFileSync(out, JSON.stringify({ target, rows: now }, null, 1))
  console.log(`snapshot: ${out} (${now!.length} rows)`)
  const at = new Date().toISOString()
  let wrote = 0, loc = 0, moved = 0
  for (const r of ok) {
    const cur = (now as Tagged[]).find((x) => x.id === r.before.id)!
    if (cur.tagged_at !== r.before.tagged_at) { moved++; continue } // re-tagged since the Claude run: leave it
    const p = jobPatch(r.after!, at)
    const q = db.from("intel_job_evidence").update(p).eq("id", cur.id)
    const { data, error: e } = await (cur.tagged_at ? q.eq("tagged_at", cur.tagged_at) : q.is("tagged_at", null)).select("id")
    if (e) throw new Error(`${cur.id}: ${e.message} (after ${wrote}; roll back with the snapshot)`)
    wrote += data?.length ?? 0
    if (data?.length && p.ai_cities.length && blank(cur.location)) {
      const { data: l, error: le } = await db.from("intel_job_evidence").update({ location: cityST(p.ai_cities[0]) }).eq("id", cur.id).or(blankOr).select("id")
      if (le) throw new Error(`${cur.id} location: ${le.message}`)
      loc += l?.length ?? 0
    }
  }
  console.log(`re-tagged: ${wrote} of ${ok.length}; location filled from the first city: ${loc}; changed since the run, skipped: ${moved}`)
}

async function rollbackRetag(db: SupabaseClient, target: string, file: string) {
  const snap = JSON.parse(readFileSync(file, "utf8"))
  if (snap.target !== target) throw new Error(`snapshot is for ${snap.target}, not ${target}`)
  let back = 0
  for (const r of snap.rows as Tagged[]) {
    const { id, job_title, company_name, ...cols } = r
    const { data, error } = await db.from("intel_job_evidence").update(cols).eq("id", id).select("id")
    if (error) throw new Error(`${id}: ${error.message}`)
    back += data?.length ?? 0
  }
  console.log(`rolled back: ${back}`)
}

async function writeTitleOnly(db: SupabaseClient, target: string, file: string) {
  const plan = JSON.parse(readFileSync(file, "utf8"))
  if (plan.target !== target) throw new Error(`plan is for ${plan.target}, not ${target}`)
  const ev = await all<{ id: string; signal_application_id: string | null; title_only: boolean | null }>(db, "intel_job_evidence", "id, signal_application_id, title_only")
  const desc = await loadDescriptions(db, [...new Set(ev.map((e) => e.signal_application_id).filter((x): x is string => !!x))])
  const fromBoard = new Set((plan.descriptions as { id: string }[]).map((d) => d.id))
  const open = ev.filter((e) => e.title_only === null)
  const yes = open.filter((e) => !fromBoard.has(e.id) && !(e.signal_application_id && desc.has(e.signal_application_id))).map((e) => e.id)
  const no = open.filter((e) => !yes.includes(e.id)).map((e) => e.id)
  let t = 0, f = 0
  for (const [ids, val] of [[yes, true], [no, false]] as [string[], boolean][]) for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await db.from("intel_job_evidence").update({ title_only: val }).in("id", ids.slice(i, i + 150)).is("title_only", null).select("id")
    if (error) throw new Error(`title_only: ${error.message} (rollback: set title_only = NULL)`)
    if (val) t += data?.length ?? 0; else f += data?.length ?? 0
  }
  console.log(`title_only: true ${t}, false ${f} (rows already set, left alone: ${ev.length - open.length})`)
}

async function writeBoardDescriptions(db: SupabaseClient, target: string, file: string) {
  const plan = JSON.parse(readFileSync(file, "utf8"))
  if (plan.target !== target) throw new Error(`plan is for ${plan.target}, not ${target}`)
  let n = 0
  for (const d of plan.descriptions as { id: string; description: string }[]) {
    const { data, error } = await db.from("intel_job_evidence").update({ board_description: d.description }).eq("id", d.id).is("board_description", null).select("id")
    if (error) throw new Error(`${d.id}: ${error.message}`)
    n += data?.length ?? 0
  }
  console.log(`board descriptions stored: ${n} of ${plan.descriptions.length}`)
}

async function clearTags(db: SupabaseClient, target: string, file: string) {
  const plan = JSON.parse(readFileSync(file, "utf8"))
  if (plan.target !== target) throw new Error(`plan is for ${plan.target}, not ${target}`)
  const ids = (plan.descriptions as { id: string }[]).map((d) => d.id)
  const { data: rows, error } = await db.from("intel_job_evidence").select(`${TAG_COLS}, board_description`).in("id", ids)
  if (error) throw new Error(error.message)
  const ready = (rows ?? []).filter((r: any) => (r.board_description ?? "").trim().length >= 200)
  if (ready.length !== ids.length) throw new Error(`${ids.length - ready.length} rows have no stored board description; run --write-board-descriptions first. Nothing cleared.`)
  const out = `tests/intel/results/retag-rollback-${new Date().toISOString().replace(/[:.]/g, "-")}.json`
  writeFileSync(out, JSON.stringify({ target, rows: ready.map(({ board_description, ...r }: any) => r) }, null, 1))
  console.log(`snapshot: ${out} (${ready.length} rows)`)
  const { data, error: e } = await db.from("intel_job_evidence")
    .update({ role_tag: null, ai_cities: null, work_mode: null, tagged_by: null, tagged_at: null }).in("id", ids).select("id")
  if (e) throw new Error(`${e.message} (roll back with the snapshot)`)
  console.log(`tags cleared: ${data?.length ?? 0}; the nightly sync tags them from the stored board description`)
}

async function main() {
  const { db, target } = connect()
  if (arg("--write-board-descriptions")) return writeBoardDescriptions(db, target, arg("--write-board-descriptions")!)
  if (arg("--clear-tags")) return clearTags(db, target, arg("--clear-tags")!)
  if (arg("--retag")) return retag(db, target, arg("--retag")!)
  if (arg("--retag-write")) return retagWrite(db, target, arg("--retag-write")!)
  if (arg("--rollback-retag")) return rollbackRetag(db, target, arg("--rollback-retag")!)
  if (arg("--write-title-only")) return writeTitleOnly(db, target, arg("--write-title-only")!)
  if (arg("--write-locations")) return writeLocations(db, target, arg("--write-locations")!)
  if (arg("--rollback-locations")) return rollbackLocations(db, target, arg("--rollback-locations")!)
  console.log(`[fill board jobs] target=${target}, DRY RUN, no writes`)

  const ev = await all<Ev>(db, "intel_job_evidence", "id, company_id, signal_application_id, job_title, company_name, location")
  const cos = new Map((await all<Co>(db, "intel_companies", "id, name, board_source, board_slug, merged_into_id")).map((c) => [c.id, c]))
  const aliases = await all<{ company_id: string; alias: string }>(db, "intel_company_aliases", "company_id, alias")
  const home = (id: string) => { let c = cos.get(id); for (let i = 0; c?.merged_into_id && i < 5; i++) c = cos.get(c.merged_into_id) ?? c; return c! }

  const appIds = [...new Set(ev.map((e) => e.signal_application_id).filter((x): x is string => !!x))]
  const link = new Map<string, string>()
  for (let i = 0; i < appIds.length; i += 150) {
    const { data, error } = await db.from("signal_applications").select("id, job_url").in("id", appIds.slice(i, i + 150))
    if (error) throw new Error(error.message)
    for (const a of data ?? []) if (!blank(a.job_url)) link.set(a.id, a.job_url.trim())
  }
  const desc = await loadDescriptions(db, appIds)
  const linkOf = (e: Ev) => (e.signal_application_id ? link.get(e.signal_application_id) ?? null : null)
  const titleOnly = (e: Ev) => !e.signal_application_id || !desc.has(e.signal_application_id)

  // Workday pod + site per company, from any saved Workday link there.
  const wdOf = new Map<string, WorkdayBoard>()
  for (const e of ev) { const b = boardFromApplyUrl(linkOf(e)); const c = home(e.company_id); if (b && c.board_source === "workday" && c.board_slug === b.tenant) wdOf.set(c.id, b) }

  const noLoc = ev.filter((e) => blank(e.location))
  const todo = ev.filter((e) => blank(e.location) || titleOnly(e))
  const found = new Map<string, Found>()
  let conflicts = 0, fetchErrors = 0
  const errSamples: string[] = []

  // A and C: the boards.
  await pool(todo, 6, async (e) => {
    const f: Found = {}
    try {
      const l = parseJobLink(linkOf(e))
      let jobs: BoardJob[] = [], via: "A" | "C" | null = null
      if (l) { const j = await jobFromLink(l); if (j) { jobs = [j]; via = "A" } }
      const c = home(e.company_id)
      if (!via && c.board_source && c.board_slug && READABLE.has(c.board_source) && !blank(e.job_title)) {
        jobs = await boardMatches(c.board_source as BoardSource, c.board_slug, e.job_title!, wdOf.get(c.id))
        if (jobs.length) via = "C"
      }
      if (via) {
        const p = agreed(jobs.map((j) => j.location))
        if (p === "conflict") { if (blank(e.location)) conflicts++ }
        else if (p && blank(e.location)) { f.location = p; f.locSource = via }
        if (titleOnly(e) && jobs.length === 1 && jobs[0].description) { f.description = jobs[0].description; f.descSource = via; f.descUrl = jobs[0].url }
      }
    } catch (err) {
      fetchErrors++
      if (errSamples.length < 8) errSamples.push(`${host(linkOf(e))}: ${String((err as Error).message).slice(0, 140)}`)
    }
    found.set(e.id, f)
  })

  // B: postings by link, through the apply_url index.
  const needB = noLoc.filter((e) => !found.get(e.id)?.location && linkOf(e))
  const variantsOf = new Map(needB.map((e) => [e.id, urlVariants(linkOf(e)!)]))
  const allVariants = [...new Set([...variantsOf.values()].flat())]
  const postByUrl = new Map<string, string | null>()
  const posts = await all<{ source: string; org_slug: string | null; company: string; title: string; location: string | null; apply_url: string | null }>(db, "postings", "source, org_slug, company, title, location, apply_url")
  try {
    for (let i = 0; i < allVariants.length; i += 15) {
      const { data, error } = await db.from("postings").select("apply_url, location").in("apply_url", allVariants.slice(i, i + 15))
      if (error) throw new Error(error.message)
      for (const p of data ?? []) postByUrl.set(p.apply_url, place(p.location))
    }
  } catch (err) {
    // Before idx_postings_apply_url exists the lookup times out; same match, in memory.
    console.log(`  postings by apply_url: ${(err as Error).message}; matching in memory instead (apply 20261216 for the index)`)
    const want = new Set(allVariants)
    for (const p of posts) if (p.apply_url && want.has(p.apply_url)) postByUrl.set(p.apply_url, place(p.location))
  }
  for (const e of needB) {
    const hits = variantsOf.get(e.id)!.filter((v) => postByUrl.has(v)).map((v) => postByUrl.get(v)!)
    const p = agreed(hits)
    if (p === "conflict") conflicts++
    else if (p && !/^anywhere\b/i.test(p)) found.set(e.id, { ...found.get(e.id), location: p, locSource: "B" })
    else if (p) found.set(e.id, { ...found.get(e.id), location: "Remote", locSource: "B" })
  }

  // D: postings with the same title at the same company.
  const needD = noLoc.filter((e) => !found.get(e.id)?.location && !blank(e.job_title))
  const byTitle = new Map<string, typeof posts>()
  for (const p of posts) { const k = titleKey(p.title); (byTitle.get(k) ?? byTitle.set(k, []).get(k)!).push(p) }
  const namesOf = new Map<string, Set<string>>()
  for (const c of cos.values()) namesOf.set(c.id, new Set([coKey(c.name)]))
  for (const a of aliases) namesOf.get(a.company_id)?.add(coKey(a.alias))
  const PSRC: Record<string, string> = { greenhouse: "grnhse", smartrecruiters: "smartrecruiters" }
  for (const e of needD) {
    const c = home(e.company_id)
    const names = new Set([...(namesOf.get(c.id) ?? []), ...(namesOf.get(e.company_id) ?? []), coKey(e.company_name)].filter(Boolean))
    const hits = (byTitle.get(titleKey(e.job_title)) ?? []).filter((p) =>
      names.has(coKey(p.company)) || (!!c.board_slug && PSRC[c.board_source ?? ""] === p.source && p.org_slug?.toLowerCase() === c.board_slug.toLowerCase()))
    const p = agreed(hits.map((h) => place(h.location)))
    if (p === "conflict") conflicts++
    else if (p) found.set(e.id, { ...found.get(e.id), location: /^anywhere\b/i.test(p) ? "Remote" : p, locSource: "D" })
  }

  // ── report ──────────────────────────────────────────────────────────────────
  const filled = noLoc.filter((e) => found.get(e.id)?.location)
  const bySrc = (s: string) => filled.filter((e) => found.get(e.id)!.locSource === s).length
  console.log(`\nSTEP 4: evidence rows with no location: ${noLoc.length}`)
  console.log(`  would fill: ${filled.length}  (A saved link on its board ${bySrc("A")}, B postings by link ${bySrc("B")}, C company board by title ${bySrc("C")}, D postings by company + title ${bySrc("D")})`)
  console.log(`  left empty because matches disagree on the place: ${conflicts}`)
  console.log(`  still empty: ${noLoc.length - filled.length}`)
  console.log(`  board requests that failed (row skipped, not retried): ${fetchErrors}`)
  for (const s of errSamples) console.log(`    ${s}`)

  const pick: Ev[] = []
  for (const s of ["A", "B", "C", "D"]) pick.push(...filled.filter((e) => found.get(e.id)!.locSource === s).slice(0, s === "A" || s === "D" ? 3 : 2))
  for (const e of filled) if (pick.length < 10 && !pick.includes(e)) pick.push(e)
  console.log(`\n  10 examples:`)
  pick.slice(0, 10).forEach((e, i) => {
    const f = found.get(e.id)!
    console.log(`  ${String(i + 1).padStart(2)}. [${f.locSource}] ${e.job_title} at ${home(e.company_id).name}  ->  ${f.location}   (saved link: ${host(linkOf(e))})`)
  })

  const to = ev.filter(titleOnly)
  const readable = to.filter((e) => { const c = home(e.company_id); return parseJobLink(linkOf(e)) || (c.board_source && READABLE.has(c.board_source)) })
  const gotDesc = to.filter((e) => found.get(e.id)?.description)
  console.log(`\nSTEP 5: title-only rows: ${to.length}`)
  console.log(`  on a readable board (link or company board): ${readable.length}`)
  console.log(`  description fetched, would be re-tagged: ${gotDesc.length}  (A ${gotDesc.filter((e) => found.get(e.id)!.descSource === "A").length}, C ${gotDesc.filter((e) => found.get(e.id)!.descSource === "C").length})`)
  console.log(`  would get the "title only" label: ${to.length - gotDesc.length}`)
  gotDesc.slice(0, 5).forEach((e) => console.log(`    ${e.job_title} at ${home(e.company_id).name}: ${found.get(e.id)!.description!.length} chars from ${host(found.get(e.id)!.descUrl ?? null)}`))

  mkdirSync("tests/intel/results", { recursive: true })
  const out = "tests/intel/results/fill-board-jobs-plan.json"
  writeFileSync(out, JSON.stringify({
    target, at: new Date().toISOString(),
    locations: filled.map((e) => ({ id: e.id, location: found.get(e.id)!.location, source: found.get(e.id)!.locSource })),
    descriptions: gotDesc.map((e) => ({ id: e.id, signal_application_id: e.signal_application_id, url: found.get(e.id)!.descUrl, description: found.get(e.id)!.description })),
    titleOnlyLabel: to.filter((e) => !found.get(e.id)?.description).map((e) => e.id),
  }, null, 1))
  console.log(`\nplan saved: ${out}`)
}
main().catch((e) => { console.error(e); process.exit(1) })
