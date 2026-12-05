#!/usr/bin/env tsx
// tests/intel/cleanup-apply.ts
//
// Company Intel cleanup step 2: applies Peri's decisions from
// cleanup-review.xlsx (exported to tests/intel/results/cleanup-decisions.json).
//
// Dry run (the default) reads prod and prints what would change. --write saves
// a rollback snapshot of every row it will change to
// tests/intel/results/cleanup-rollback-<time>.json, then applies.
// --rollback <file> puts every snapshotted row back.
//
// What each decision becomes (merges are a pointer, per 20261208_intel_database.sql):
//   Bad names, all of a company's jobs to one name: merge into that company if
//     it exists, else rename (the old name stays as a spelling, so the sync
//     keeps matching it).
//   Bad names, mixed: each job's saved job and evidence row re-pointed to its
//     company (created if new); the bad company is then dropped.
//   "remove": the job stays on its bad company, which is dropped
//     (status 'dropped': hidden from Company Intel, nothing deleted).
//   Duplicates "same": every company in a group of "same" pairs points
//     (merged_into_id) at the one whose name is the name to keep; if none has
//     it, the one with most jobs + contacts is renamed to it.
//   Duplicates "brand of": parent_company_id, after merges.
//
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY in the shell
//   npx tsx tests/intel/cleanup-apply.ts --target prod [--write | --rollback <file>]

import { readFileSync, writeFileSync } from "node:fs"
import type { SupabaseClient } from "@supabase/supabase-js"
import { isJunkName } from "../../lib/intel/names"
import { norm } from "../../lib/intel/plan"
import { arg, connect } from "./cli"

const DIR = "tests/intel/results"
type Co = { id: string; name: string; name_norm: string; status: string; merged_into_id: string | null; parent_company_id: string | null; intel_edited_at: string | null }
type Ev = { id: string; company_id: string; signal_application_id: string | null }
type Bad = { current: string; suggested: string; decision: string; company_id: string; job_ids: string[] }
type Dup = { aName: string; bName: string; label: string; keep: string; decision: string; parent: string; a: string; b: string }

async function all<T>(db: SupabaseClient, t: string, cols: string): Promise<T[]> {
  const out: T[] = []
  for (let f = 0; ; f += 1000) {
    const { data, error } = await db.from(t).select(cols).order("id").range(f, f + 999)
    if (error) throw new Error(`${t}: ${error.message}`)
    out.push(...(data as T[]))
    if (data.length < 1000) return out
  }
}
const chunks = <T,>(xs: T[], n = 100) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n))
const isRemove = (d: string) => /^(remove|this is a test)/i.test(d.trim()) || /^leave unlinked$/i.test(d.trim())

async function plan(db: SupabaseClient) {
  const { bad, dup } = JSON.parse(readFileSync(`${DIR}/cleanup-decisions.json`, "utf8")) as { bad: Bad[]; dup: Dup[] }
  const cos = await all<Co>(db, "intel_companies", "id, name, name_norm, status, merged_into_id, parent_company_id, intel_edited_at")
  const ev = await all<Ev>(db, "intel_job_evidence", "id, company_id, signal_application_id")
  const aliases = await all<{ company_id: string; alias_norm: string }>(db, "intel_company_aliases", "company_id, alias_norm")
  const contacts = await all<{ company_id: string | null }>(db, "intel_contacts", "company_id")
  const byId = new Map(cos.map((c) => [c.id, c]))
  const byNorm = new Map(cos.map((c) => [c.name_norm, c.id]))
  const byAlias = new Map(aliases.map((a) => [a.alias_norm, a.company_id]))
  const evById = new Map(ev.map((e) => [e.id, e]))
  const jobsOf = new Map<string, number>(); for (const e of ev) jobsOf.set(e.company_id, (jobsOf.get(e.company_id) ?? 0) + 1)
  const ctOf = new Map<string, number>(); for (const c of contacts) if (c.company_id) ctOf.set(c.company_id, (ctOf.get(c.company_id) ?? 0) + 1)
  const weight = (id: string) => (jobsOf.get(id) ?? 0) + (ctOf.get(id) ?? 0)
  const nameOf = (id: string) => byId.get(id)?.name ?? `(new) ${id}`
  const cannot: string[] = [], notes: string[] = []

  // ── bad names ──
  type JobFate = { evId: string; companyId: string; target: string | null } // null = remove
  const fates: JobFate[] = []
  for (const b of bad) for (const j of b.job_ids) fates.push({ evId: j, companyId: b.company_id, target: isRemove(b.decision) ? null : b.decision.trim() })
  for (const f of fates) if (!evById.has(f.evId)) cannot.push(`bad names: job ${f.evId} no longer exists`)
  const badCompanies = new Set(fates.map((f) => f.companyId))

  // ── duplicates: groups of "same" (skipping pairs that touch a bad-name company) ──
  const parentOf = new Map<string, string>()
  const find = (x: string): string => { while (parentOf.has(x) && parentOf.get(x) !== x) x = parentOf.get(x)!; return x }
  const sameKeep = new Map<string, Set<string>>() // root -> keep names (filled after union)
  const samePairs = dup.filter((d) => d.decision === "same")
  for (const d of dup) if (d.decision !== "same" && d.decision !== "brand of" && d.decision !== "different") cannot.push(`duplicates: "${d.aName}" / "${d.bName}": unknown decision "${d.decision}"`)
  const usable: Dup[] = []
  for (const d of samePairs) {
    if (!byId.has(d.a) || !byId.has(d.b)) { cannot.push(`duplicates: "${d.aName}" / "${d.bName}": a company no longer exists`); continue }
    if (badCompanies.has(d.a) || badCompanies.has(d.b)) {
      const bn = badCompanies.has(d.a) ? d.aName : d.bName
      const allRemoved = fates.filter((f) => f.companyId === (badCompanies.has(d.a) ? d.a : d.b)).every((f) => f.target === null)
      if (allRemoved) { notes.push(`duplicates: "${d.aName}" / "${d.bName}" skipped: "${bn}" is removed in Bad names`); continue }
      // a bad-name company merging into the same name as its Bad names decision is the same operation
      const target = fates.find((f) => f.companyId === (badCompanies.has(d.a) ? d.a : d.b))?.target
      if (target && norm(target) === norm(d.keep)) { notes.push(`duplicates: "${d.aName}" / "${d.bName}" is the same as its Bad names row`); continue }
      cannot.push(`duplicates: "${d.aName}" / "${d.bName}": "${bn}" also has a different Bad names decision`); continue
    }
    usable.push(d)
    const ra = find(d.a), rb = find(d.b)
    if (ra !== rb) parentOf.set(rb, ra)
  }
  const groups = new Map<string, Set<string>>()
  for (const d of usable) for (const x of [d.a, d.b]) { const r = find(x); (groups.get(r) ?? groups.set(r, new Set()).get(r)!).add(x) }
  for (const d of usable) { const r = find(d.a); (sameKeep.get(r) ?? sameKeep.set(r, new Set()).get(r)!).add(d.keep.trim()) }

  // groups whose pairs all name the same company to keep are one group
  const byKeep = new Map<string, { keep: string; members: Set<string> }>()
  for (const [r, members] of groups) {
    const keeps = [...sameKeep.get(r)!]
    if (new Set(keeps.map(norm)).size > 1) { cannot.push(`duplicates: ${[...members].map(nameOf).join(" / ")}: the pairs name different companies to keep (${keeps.join(" vs ")})`); continue }
    const kn = norm(keeps[0]), g = byKeep.get(kn)
    if (g) { for (const m of members) g.members.add(m); notes.push(`duplicates: two groups both keep "${keeps[0]}": joined`) }
    else byKeep.set(kn, { keep: keeps[0], members: new Set(members) })
  }
  const winnerOf = new Map<string, string>() // loser -> winner
  const renames = new Map<string, string>() // company id -> new name
  for (const [kn, { keep, members }] of byKeep) {
    let winner = [...members].find((m) => byId.get(m)!.name_norm === kn)
    if (!winner) {
      const holder = byNorm.get(kn)
      if (holder && badCompanies.has(holder)) { cannot.push(`duplicates: ${[...members].map(nameOf).join(" / ")}: name to keep "${keep}" is a Bad names company`); continue }
      if (holder) { winner = holder; notes.push(`duplicates: ${[...members].map(nameOf).join(" / ")} merge into the existing "${nameOf(holder)}"`) }
      else { winner = [...members].sort((a, b) => weight(b) - weight(a) || a.localeCompare(b))[0]; renames.set(winner, keep) }
    }
    for (const m of members) if (m !== winner) winnerOf.set(m, winner)
  }
  const final = (id: string) => winnerOf.get(id) ?? id

  // ── bad names → merges, renames, per-job moves, drops ──
  const newCompanies = new Map<string, string>() // norm -> name
  const resolve = (name: string): { id?: string; isNew?: boolean } => {
    const n = norm(name), id = byNorm.get(n) ?? byAlias.get(n)
    if (id) return { id: final(id) }
    for (const [cid, nn] of renames) if (norm(nn) === n) return { id: cid }
    newCompanies.set(n, name); return { isNew: true }
  }
  const moves: { evId: string; appId: string | null; from: string; toName: string; toId?: string }[] = []
  const drops = new Set<string>()
  const apps = new Map<string, { id: string; company_name: string | null }>()
  for (const c of chunks(fates.map((f) => evById.get(f.evId)?.signal_application_id).filter(Boolean) as string[])) {
    const { data, error } = await db.from("signal_applications").select("id, company_name").in("id", c)
    if (error) throw new Error(`signal_applications: ${error.message}`)
    for (const a of data) apps.set(a.id, a)
  }
  for (const cid of badCompanies) {
    const fs = fates.filter((f) => f.companyId === cid && evById.has(f.evId))
    const targets = new Set(fs.map((f) => f.target === null ? "\u0000remove" : norm(f.target)))
    const allEv = ev.filter((e) => e.company_id === cid).length
    if (targets.size === 1 && !targets.has("\u0000remove") && fs.length === allEv) {
      const t = fs[0].target!, r = resolve(t)
      if (r.id && r.id !== cid) { winnerOf.set(cid, r.id); notes.push(`bad names: "${nameOf(cid)}" merges into "${nameOf(r.id)}"`) }
      else if (r.isNew) { newCompanies.delete(norm(t)); renames.set(cid, t) }
      continue
    }
    for (const f of fs) {
      if (f.target === null) continue
      const e = evById.get(f.evId)!, r = resolve(f.target)
      const raw = e.signal_application_id ? apps.get(e.signal_application_id)?.company_name ?? null : null
      if (e.signal_application_id && !isJunkName(raw)) { cannot.push(`bad names: job ${f.evId} ("${raw}") to "${f.target}": the sync would move it back (its saved name is not on the blocklist)`); continue }
      moves.push({ evId: f.evId, appId: e.signal_application_id, from: cid, toName: f.target, toId: r.id })
    }
    if (ev.filter((e) => e.company_id === cid).length - moves.filter((m) => m.from === cid).length > 0 || fs.some((f) => f.target === null)) drops.add(cid)
  }
  // a renamed company must not take a name another company has
  for (const [cid, nn] of renames) { const h = byNorm.get(norm(nn)); if (h && h !== cid) { cannot.push(`rename "${nameOf(cid)}" to "${nn}": another company has that name`); renames.delete(cid) } }
  // every renamed company keeps its old name as a spelling
  const missingAlias = [...renames.keys()].filter((cid) => byAlias.get(byId.get(cid)!.name_norm) !== cid)

  // ── brand of ──
  const parents = new Map<string, string>()
  for (const d of dup.filter((x) => x.decision === "brand of")) {
    if (!byId.has(d.a) || !byId.has(d.b)) { cannot.push(`brand of: "${d.aName}" / "${d.bName}": a company no longer exists`); continue }
    const pRaw = d.parent === d.aName ? d.a : d.parent === d.bName ? d.b : norm(d.keep) === byId.get(d.a)!.name_norm ? d.a : norm(d.keep) === byId.get(d.b)!.name_norm ? d.b : null
    if (!pRaw) { cannot.push(`brand of: "${d.aName}" / "${d.bName}": no parent named`); continue }
    const child = final(pRaw === d.a ? d.b : d.a), parent = final(pRaw)
    if (drops.has(child) || drops.has(parent)) { notes.push(`brand of: "${d.aName}" / "${d.bName}" skipped: one is removed`); continue }
    if (child === parent) { notes.push(`brand of: "${d.aName}" / "${d.bName}" skipped: merged into one company`); continue }
    if (parents.has(child) && parents.get(child) !== parent) { cannot.push(`brand of: "${nameOf(child)}" has two parents ("${nameOf(parents.get(child)!)}" and "${nameOf(parent)}")`); continue }
    if (parents.get(parent) === child) { cannot.push(`brand of: "${nameOf(child)}" and "${nameOf(parent)}" each the other's parent`); continue }
    parents.set(child, parent)
  }
  // flatten merge chains
  for (const [l] of winnerOf) { let w = winnerOf.get(l)!; while (winnerOf.has(w)) w = winnerOf.get(w)!; winnerOf.set(l, w) }

  return { cos, byId, ev, winnerOf, renames, newCompanies, moves, drops, parents, cannot, notes, missingAlias, nameOf, jobsOf, ctOf }
}

async function main() {
  const { db } = connect()
  if (arg("--rollback")) return rollback(db, arg("--rollback")!)
  const p = await plan(db)
  const active = p.cos.filter((c) => !c.merged_into_id && c.status === "active").length
  const rolled = [...p.winnerOf.keys()].reduce((s, l) => s + (p.jobsOf.get(l) ?? 0), 0)
  const rolledCt = [...p.winnerOf.keys()].reduce((s, l) => s + (p.ctOf.get(l) ?? 0), 0)
  const droppedJobs = [...p.drops].reduce((s, d) => s + (p.jobsOf.get(d) ?? 0), 0) - p.moves.filter((m) => p.drops.has(m.from)).length
  const lines = [
    `companies shown in Company Intel now: ${active} (of ${p.cos.length} rows)`,
    `merges: ${p.winnerOf.size} companies point into ${new Set(p.winnerOf.values()).size} — ${rolled} saved jobs and ${rolledCt} contacts now show under the company kept`,
    `renames: ${p.renames.size}`, ...[...p.renames].map(([id, n]) => `    "${p.nameOf(id)}" -> "${n}"`),
    `new companies: ${p.newCompanies.size}`, ...[...p.newCompanies.values()].map((n) => `    ${n}`),
    `jobs moved one by one (saved job + evidence): ${p.moves.length}`, ...p.moves.map((m) => `    "${p.nameOf(m.from)}" -> "${m.toName}"${m.toId ? "" : " (new)"}`),
    `parent links: ${p.parents.size}`,
    `removed (company dropped, nothing deleted): ${p.drops.size} companies, ${droppedJobs} saved jobs`, ...[...p.drops].map((d) => `    ${p.nameOf(d)}`),
    `companies shown after: ${active - p.winnerOf.size - p.drops.size + p.newCompanies.size}`,
    `renamed companies missing their old name as a spelling (alias added): ${p.missingAlias.length}`,
    ``, `can't apply: ${p.cannot.length}`, ...p.cannot.map((c) => `    ${c}`),
    ``, `notes: ${p.notes.length}`, ...p.notes.map((c) => `    ${c}`),
    ``, `merges:`, ...[...p.winnerOf].sort((a, b) => p.nameOf(a[1]).localeCompare(p.nameOf(b[1]))).map(([l, w]) => `    ${p.nameOf(l)}  ->  ${p.renames.get(w) ?? p.nameOf(w)}`),
    ``, `parents:`, ...[...p.parents].map(([c, par]) => `    ${p.nameOf(c)}  under  ${p.renames.get(par) ?? p.nameOf(par)}`),
  ]
  console.log(lines.join("\n"))
  if (!process.argv.includes("--write")) { console.log("\nDry run: nothing was written."); return }
  await apply(db, p)
}

// ── write ─────────────────────────────────────────────────────────────────────
type P = Awaited<ReturnType<typeof plan>>
const must = <T,>(r: { data: T; error: { message: string } | null }, what: string) => { if (r.error) throw new Error(`${what}: ${r.error.message}`); return r.data }

async function apply(db: SupabaseClient, p: P) {
  const touched = new Set([...p.winnerOf.keys(), ...p.renames.keys(), ...p.drops, ...p.parents.keys()])
  const coRows = must(await db.from("intel_companies").select("*").in("id", [...touched]), "snapshot companies")
  const evIds = p.moves.map((m) => m.evId), appIds = p.moves.map((m) => m.appId).filter(Boolean) as string[]
  const evRows = evIds.length ? must(await db.from("intel_job_evidence").select("id, company_id").in("id", evIds), "snapshot evidence") : []
  const appRows = appIds.length ? must(await db.from("signal_applications").select("id, intel_company_id").in("id", appIds), "snapshot applications") : []
  const file = `${DIR}/cleanup-rollback-${new Date().toISOString().replace(/[:.]/g, "-")}.json`
  const snap = { at: new Date().toISOString(), companies: coRows, evidence: evRows, applications: appRows, createdCompanies: [] as string[], createdAliases: [] as string[] }
  writeFileSync(file, JSON.stringify(snap, null, 2))
  console.log(`\nrollback snapshot: ${file}`)
  const now = new Date().toISOString()

  // new companies
  const newId = new Map<string, string>()
  for (const [n, name] of p.newCompanies) {
    const row = must(await db.from("intel_companies").insert({ name, intel_edited_at: now }).select("id").single(), `create ${name}`) as { id: string }
    newId.set(n, row.id); snap.createdCompanies.push(row.id); writeFileSync(file, JSON.stringify(snap, null, 2))
  }
  // old names kept as spellings before renaming
  for (const cid of p.missingAlias) {
    const row = must(await db.from("intel_company_aliases").insert({ company_id: cid, alias: p.byId.get(cid)!.name, source: "manual", note: "cleanup 2026-12-05: name before rename" }).select("id").single(), "alias") as { id: string }
    snap.createdAliases.push(row.id); writeFileSync(file, JSON.stringify(snap, null, 2))
  }
  for (const [cid, name] of p.renames) must(await db.from("intel_companies").update({ name, intel_edited_at: now }).eq("id", cid), `rename ${cid}`)
  for (const m of p.moves) {
    const to = m.toId ?? newId.get(norm(m.toName))!
    if (m.appId) must(await db.from("signal_applications").update({ intel_company_id: to }).eq("id", m.appId), `move app ${m.appId}`)
    must(await db.from("intel_job_evidence").update({ company_id: to }).eq("id", m.evId), `move evidence ${m.evId}`)
  }
  for (const [l, w] of p.winnerOf) must(await db.from("intel_companies").update({ merged_into_id: w, intel_edited_at: now }).eq("id", l), `merge ${l}`)
  for (const [c, par] of p.parents) must(await db.from("intel_companies").update({ parent_company_id: par, intel_edited_at: now }).eq("id", c), `parent ${c}`)
  for (const d of p.drops) must(await db.from("intel_companies").update({ status: "dropped", intel_edited_at: now }).eq("id", d), `drop ${d}`)

  const after = await all<Co>(db, "intel_companies", "id, name, name_norm, status, merged_into_id, parent_company_id, intel_edited_at")
  console.log(`companies shown in Company Intel after: ${after.filter((c) => !c.merged_into_id && c.status === "active").length} (of ${after.length} rows)`)
}

async function rollback(db: SupabaseClient, file: string) {
  const s = JSON.parse(readFileSync(file, "utf8"))
  for (const c of s.companies) must(await db.from("intel_companies").update({ name: c.name, status: c.status, merged_into_id: c.merged_into_id, parent_company_id: c.parent_company_id, intel_edited_at: c.intel_edited_at }).eq("id", c.id), `restore ${c.id}`)
  for (const a of s.applications) must(await db.from("signal_applications").update({ intel_company_id: a.intel_company_id }).eq("id", a.id), `restore app ${a.id}`)
  for (const e of s.evidence) must(await db.from("intel_job_evidence").update({ company_id: e.company_id }).eq("id", e.id), `restore evidence ${e.id}`)
  if (s.createdAliases.length) must(await db.from("intel_company_aliases").delete().in("id", s.createdAliases), "delete created aliases")
  if (s.createdCompanies.length) must(await db.from("intel_companies").delete().in("id", s.createdCompanies), "delete created companies")
  console.log(`rolled back from ${file}`)
}

main().catch((e) => { console.error(e); process.exit(1) })
