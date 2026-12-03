#!/usr/bin/env tsx
// tests/intel/backfill.ts
//
// The intel backfill: shared companies and contacts from signal_applications,
// network_companies and network_contacts (rules in tests/intel/plan.ts,
// decisions in docs/intel-database-decisions.md).
//
// DRY RUN BY DEFAULT: reads only, writes the report to tests/intel/out/.
// --apply writes; on prod it also needs --confirm prod. Needs both migrations
// (20261208_intel_database.sql, 20261209_...no_default.sql) applied first.
//
// RE-RUNNABLE. A company is found again through any of its spellings
// (intel_company_aliases.alias_norm), a contact through the network_contacts
// rows already linked to it or its LinkedIn URL, and a give through
// (contact, client). Links are only filled where empty. A second run adds
// nothing; a run after new data adds only the new.
//
// Credentials come from the shell, never a .env file:
//   SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL), SUPABASE_SERVICE_ROLE_KEY
//
//   NODE_OPTIONS=--use-system-ca npx tsx tests/intel/backfill.ts --target dev
//   NODE_OPTIONS=--use-system-ca npx tsx tests/intel/backfill.ts --target dev --apply
//   NODE_OPTIONS=--use-system-ca npx tsx tests/intel/backfill.ts --target prod --apply --confirm prod
//
// Then verify with tests/intel/backfill-check.ts.
//
// Output (contact names inside, so the folder is gitignored):
//   report.md, companies.csv, merges.csv, review.csv, personal-contacts.csv,
//   excluded-profiles.csv, and apply-log.md after --apply.

import { randomUUID } from "node:crypto"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { SupabaseClient } from "@supabase/supabase-js"
import { all, arg, buildPlan, clean, connect, load, norm, type Loaded, type Plan } from "./plan"

const apply = process.argv.includes("--apply")
const outDir = arg("--out") ?? join("tests", "intel", "out")

const cell = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
const csv = (head: string[], rows: unknown[][]) => [head, ...rows].map((r) => r.map(cell).join(",")).join("\n") + "\n"
const chunks = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n))
async function pool<T>(items: T[], limit: number, fn: (t: T) => Promise<void>) {
  let i = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (i < items.length) await fn(items[i++]) }))
}
const must = <T>(r: { data: T; error: { message: string } | null }, what: string): T => { if (r.error) throw new Error(`${what}: ${r.error.message}`); return r.data }

async function main() {
  const { db, target } = connect()
  if (apply && target === "prod" && arg("--confirm") !== "prod") throw new Error("Writing to prod needs --confirm prod")
  console.log(`[intel backfill] target=${target}, ${apply ? "APPLY (writes)" : "dry run, read-only"}`)
  const d = await load(db)
  const plan = buildPlan(d)
  const md = report(d, plan, target)
  console.log(md.split("## 10 sample merges")[0])
  if (!apply) { console.log(`Full report and CSVs in ${outDir}. Nothing written.`); return }
  const log = await write(db, d, plan)
  writeFileSync(join(outDir, "apply-log.md"), log)
  console.log(log)
}

// ── report ───────────────────────────────────────────────────────────────────
function report(d: Loaded, p: Plan, target: string): string {
  mkdirSync(outDir, { recursive: true })
  const who = new Map(d.profiles.map((x) => [x.id, x.name ?? x.id]))
  const ncoName = new Map(d.ncos.map((c) => [c.id, c.name]))
  const list = [...p.cos.values()].sort((a, b) => b.appIds.length - a.appIds.length || a.key.localeCompare(b.key))
  const merges = list.filter((c) => new Set([...c.spellings.keys()].map(norm)).size > 1)
  writeFileSync(join(outDir, "companies.csv"), csv(["name", "key", "saved_jobs", "clients", "spellings", "boards", "last_saved", "only_on_networking_boards"],
    list.map((c) => [c.name, c.key, c.appIds.length, c.clients.size, c.spellings.size, [...c.boards].join(" "), c.lastSeen.slice(0, 10), c.boardOnly])))
  writeFileSync(join(outDir, "merges.csv"), csv(["company", "spelling", "rows", "joined_by"],
    merges.flatMap((c) => [...c.spellings].map(([s, v]) => [c.name, s, v.n, v.via]))))
  writeFileSync(join(outDir, "review.csv"), csv(["type", "detail"], p.review.map((r) => [r.type, r.detail])))
  writeFileSync(join(outDir, "personal-contacts.csv"), csv(["network_contact_id", "client", "contact", "title", "company", "relationship", "added_by", "why_flagged"],
    p.personal.map(({ ct, why }) => [ct.id, who.get(ct.client_profile_id), `${ct.first_name} ${ct.last_name}`, ct.title,
      ct.company_id ? ncoName.get(ct.company_id) : "", ct.relationship, ct.created_by_role, why])))
  writeFileSync(join(outDir, "excluded-profiles.csv"), csv(["profile_id", "name", "email", "saved_jobs", "board_companies", "contacts"],
    p.testProfiles.map((x) => [x.id, x.name, x.email, d.apps.filter((a) => a.profile_id === x.id).length,
      d.ncos.filter((c) => c.client_profile_id === x.id).length, d.ncts.filter((c) => c.client_profile_id === x.id).length])))

  const sample = merges.length <= 10 ? merges : Array.from({ length: 10 }, (_, i) => merges[Math.floor((i * merges.length) / 10)])
  const reviewTypes = p.review.reduce((m, r) => m.set(r.type, (m.get(r.type) ?? 0) + 1), new Map<string, number>())
  const gives = p.groups.reduce((n, g) => n + g.gives.length, 0)
  const now = Date.now(), D90 = 90 * 864e5
  const atLimit = p.groups.filter((g) => g.gives.filter((x) => now - Date.parse(x.at) <= D90).length >= 2).length
  let prev = Infinity
  const md = [
    `# Intel backfill (${target}, ${new Date().toISOString().slice(0, 16)}Z)`, "",
    "## Company count by step",
    ...p.steps.map(([s, n]) => { const flag = n > prev ? "  << WENT UP" : ""; prev = n; return `- ${s}: ${n}${flag}` }),
    `- **Final: ${p.cos.size}** (${list.filter((c) => !c.boardOnly).length} with saved jobs, ${list.filter((c) => c.boardOnly).length} only on networking boards)`,
    `- If the website lookup merged every near-duplicate candidate: ${p.ifLookupMergedAll}`, "",
    "## Companies",
    `- Test profiles left out: ${p.testProfiles.length} (excluded-profiles.csv)`,
    `- Saved jobs to link: ${p.appKey.size}; board companies to link: ${p.ncoKey.size}`,
    `- Auto-merges: ${merges.length} companies gather ${merges.reduce((n, c) => n + c.spellings.size, 0)} spellings`,
    `- Employer taken from the job link: ${p.fromLink}; dropped (no name, no employer in link): ${p.dropped}; junk rows: ${p.junkRows}`,
    `- Sites with 4+ unrelated names, treated as aggregators: ${p.newAggregators.length ? p.newAggregators.join(", ") : "none"}`, "",
    "## Review", `- Items: ${p.review.length}`, ...[...reviewTypes].map(([t, n]) => `  - ${t}: ${n}`), "",
    "## Contacts",
    ...p.contactSteps.map(([s, n]) => `- ${s}: ${n}`),
    `- Shared contacts to create: ${p.groups.length} (${p.groups.filter((g) => g.gives.length > 1).length} on 2+ clients' boards)`,
    `- Gives rows (contact x client): ${gives}; at the 2-in-90 limit today: ${atLimit}`,
    `- Kept contacts that look personal (shared, as decided): ${p.personal.length} (personal-contacts.csv)`, "",
    "## 10 sample merges",
    ...sample.map((c) => `- **${c.name}** <- ${[...c.spellings].map(([s, v]) => `"${s}" (${v.n}, ${v.via})`).join(", ")}`), "",
    "## Top 15 Review items",
    ...p.review.slice(0, 15).map((r) => `- ${r.type}: ${r.detail}`), "",
  ].join("\n")
  writeFileSync(join(outDir, "report.md"), md)
  return md
}

// ── apply ────────────────────────────────────────────────────────────────────
async function write(db: SupabaseClient, d: Loaded, p: Plan): Promise<string> {
  const t0 = Date.now()
  const log: string[] = [`# Apply log (${new Date().toISOString().slice(0, 16)}Z)`, ""]
  const note = (s: string) => { log.push(`- ${s}`); console.log(`  ${s}`) }

  // Current state: what an earlier run already wrote.
  const [coRows, aliasRows, ctRows, appLinks, ncoLinks, nctLinks] = await Promise.all([
    all<{ id: string; name_norm: string }>(db, "intel_companies", "id, name_norm"),
    all<{ id: string; company_id: string; alias_norm: string }>(db, "intel_company_aliases", "id, company_id, alias_norm"),
    all<{ id: string; linkedin_url: string | null }>(db, "intel_contacts", "id, linkedin_url"),
    all<{ id: string; intel_company_id: string | null }>(db, "signal_applications", "id, intel_company_id"),
    all<{ id: string; intel_company_id: string | null }>(db, "network_companies", "id, intel_company_id"),
    all<{ id: string; intel_contact_id: string | null }>(db, "network_contacts", "id, intel_contact_id"),
  ])
  const byAlias = new Map(aliasRows.map((a) => [a.alias_norm, a.company_id]))
  const byNameNorm = new Map(coRows.map((c) => [c.name_norm, c.id]))
  const byLinkedin = new Map(ctRows.filter((c) => c.linkedin_url).map((c) => [c.linkedin_url!.toLowerCase(), c.id]))
  const appLinked = new Map(appLinks.map((a) => [a.id, a.intel_company_id]))
  const ncoLinked = new Map(ncoLinks.map((a) => [a.id, a.intel_company_id]))
  const nctLinked = new Map(nctLinks.map((a) => [a.id, a.intel_contact_id]))
  note(`Already there: ${coRows.length} companies, ${aliasRows.length} aliases, ${ctRows.length} contacts`)

  // 1. Companies.
  const companyId = new Map<string, string>() // plan key -> intel_companies.id
  const newCompanies: Record<string, unknown>[] = []
  for (const c of p.cos.values()) {
    // The company's exact name first: a spelling can point elsewhere (the first
    // prod run filed "UTA" under United Talent Agency), a name cannot.
    const hit = byNameNorm.get(norm(c.name)) ?? [c.name, ...c.spellings.keys()].map((s) => byAlias.get(norm(s))).find(Boolean)
    if (hit) { companyId.set(c.key, hit); continue }
    const id = randomUUID()
    companyId.set(c.key, id); byNameNorm.set(norm(c.name), id)
    const board = c.namedBoards.size === 1 ? [...c.namedBoards][0].split("|") : null
    newCompanies.push({ id, name: c.name, board_source: board?.[0] ?? null, board_slug: board?.[1] ?? null })
  }
  for (const part of chunks(newCompanies, 200)) must(await db.from("intel_companies").insert(part), "insert intel_companies")
  note(`Companies created: ${newCompanies.length}`)

  // 2a. A company's own name always belongs to that company. Repairs the first
  //     prod run (2026-12-03), where a "board wins" application lent its
  //     spelling ("UTA") to the board company (United Talent Agency) and the
  //     separate company of that name was left with no alias.
  let repointed = 0
  for (const c of p.cos.values()) {
    const n = norm(c.name), cid = companyId.get(c.key)!, holder = byAlias.get(n)
    if (!n || !holder || holder === cid) continue
    must(await db.from("intel_company_aliases").update({ company_id: cid, note: "re-pointed: this is the company's own name" }).eq("alias_norm", n), "re-point alias")
    byAlias.set(n, cid); repointed++
  }
  note(`Aliases handed back to the company they name: ${repointed}`)

  // 2. Aliases: every spelling, the display name, and employer_aliases
  //    spellings that resolve to a company here. One row per normalized text.
  const newAliases = new Map<string, Record<string, unknown>>()
  let aliasConflicts = 0
  const addAlias = (alias: string, key: string, source: string) => {
    const n = norm(alias), cid = companyId.get(key)
    if (!n || !cid || newAliases.has(n)) return
    const have = byAlias.get(n)
    if (have) { if (have !== cid) aliasConflicts++; return }
    newAliases.set(n, { company_id: cid, alias, source })
  }
  for (const c of p.cos.values()) {
    addAlias(c.name, c.key, "backfill")
    for (const [s, v] of c.spellings) addAlias(s, c.key, v.via === "employer from job link" ? "link" : "backfill")
  }
  for (const a of d.aliases) { const k = clean(norm(a.canonical)); if (p.cos.has(k)) addAlias(a.alias, k, "employer_aliases") }
  for (const part of chunks([...newAliases.values()], 500))
    must(await db.from("intel_company_aliases").upsert(part, { onConflict: "alias_norm", ignoreDuplicates: true }), "insert intel_company_aliases")
  note(`Aliases created: ${newAliases.size}; spellings already pointing at another company (left as they are): ${aliasConflicts}`)

  // 3. Link saved jobs and board companies, only where empty.
  const linkTable = async (table: string, ids: Map<string, string>, current: Map<string, string | null>) => {
    const byCompany = new Map<string, string[]>()
    let other = 0
    for (const [rowId, key] of ids) {
      const cid = companyId.get(key)!, now = current.get(rowId)
      if (now === cid) continue
      if (now) { other++; continue }
      const l = byCompany.get(cid) ?? []; l.push(rowId); byCompany.set(cid, l)
    }
    let n = 0
    await pool([...byCompany], 8, async ([cid, rowIds]) => {
      for (const part of chunks(rowIds, 200)) {
        must(await db.from(table).update({ intel_company_id: cid }).in("id", part).is("intel_company_id", null), `link ${table}`)
        n += part.length
      }
    })
    note(`${table} linked: ${n}; already linked to a different company (left): ${other}`)
  }
  await linkTable("signal_applications", p.appKey, appLinked)
  await linkTable("network_companies", p.ncoKey, ncoLinked)

  // 4. Contacts.
  const contactId = new Map<string, string>() // group key -> intel_contacts.id
  const newContacts: Record<string, unknown>[] = []
  for (const g of p.groups) {
    const linked = g.rows.map((r) => nctLinked.get(r.id)).find(Boolean)
    const hit = linked ?? (g.rep.linkedin_url ? byLinkedin.get(g.rep.linkedin_url.toLowerCase()) : undefined)
    if (hit) { contactId.set(g.key, hit); continue }
    const id = randomUUID()
    contactId.set(g.key, id)
    if (g.rep.linkedin_url) byLinkedin.set(g.rep.linkedin_url.toLowerCase(), id)
    newContacts.push({
      id, company_id: g.companyKey ? companyId.get(g.companyKey) ?? null : null,
      first_name: g.rep.first_name, last_name: g.rep.last_name, title: g.rep.title, email: g.rep.email,
      linkedin_url: g.rep.linkedin_url, source: "backfill",
    })
  }
  for (const part of chunks(newContacts, 200)) must(await db.from("intel_contacts").insert(part), "insert intel_contacts")
  note(`Contacts created: ${newContacts.length}`)

  // 5. Link network_contacts rows to their shared contact, only where empty.
  let ctLinked = 0
  await pool(p.groups, 8, async (g) => {
    const ids = g.rows.filter((r) => !nctLinked.get(r.id)).map((r) => r.id)
    if (!ids.length) return
    must(await db.from("network_contacts").update({ intel_contact_id: contactId.get(g.key)! }).in("id", ids).is("intel_contact_id", null), "link network_contacts")
    ctLinked += ids.length
  })
  note(`network_contacts linked: ${ctLinked}`)

  // 6. Gives: one per contact per client, dated when the contact first landed
  //    on that client's board. They count toward 2-in-90 (decided).
  const profileIds = new Set(d.profiles.map((x) => x.id))
  const gives = p.groups.flatMap((g) => g.gives.map((x) => ({
    contact_id: contactId.get(g.key)!, client_profile_id: x.client, network_contact_id: x.row.id, given_at: x.at,
    given_by: x.row.created_by_role === "coach" && x.row.created_by_id && profileIds.has(x.row.created_by_id) ? x.row.created_by_id : null,
    source: "backfill",
  })))
  let givesNew = 0
  for (const part of chunks(gives, 500))
    givesNew += (must(await db.from("intel_contact_gives").upsert(part, { onConflict: "contact_id,client_profile_id", ignoreDuplicates: true }).select("id"), "insert intel_contact_gives") ?? []).length
  note(`Gives created: ${givesNew}; already there (skipped): ${gives.length - givesNew}`)

  note(`Done in ${Math.round((Date.now() - t0) / 1000)}s. Verify with tests/intel/backfill-check.ts.`)
  return log.join("\n") + "\n"
}

main().catch((e) => { console.error(e); process.exit(1) })
