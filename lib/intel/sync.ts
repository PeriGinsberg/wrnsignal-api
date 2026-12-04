// lib/intel/sync.ts
//
// The intel sync: brings the shared tables (intel_*) up to date with SIGNAL.
// Run nightly by /api/internal/intel/sync, and by tests/intel/sync.ts
// --apply. Decisions: docs/intel-database-decisions.md and the nightly sync
// plan approved 2026-12-03.
//
// FULL RE-PLAN, DIFF-ONLY WRITES. Every run rebuilds the whole plan from SIGNAL
// (lib/intel/plan.ts), compares it with the intel tables and writes only the
// difference. No "changed since" watermark: signal_applications.updated_at is
// not maintained by anything, and a full re-plan repairs a missed night on its
// own. The diff is pure (plan + state -> operations) so it is tested on
// made-up rows (lib/intel/sync.test.ts); apply only executes it.
//
// WHAT A RUN DOES
//   - links new saved jobs and board companies, creating companies and their
//     spellings as needed; RE-LINKS a row whose company name was edited
//   - snapshots every linked saved job (title, company name, location by the
//     rule in lib/intel/location.ts, date saved) as
//     permanent evidence; a later re-link moves the evidence, nothing removes it
//   - adds new coach-added contacts, matched to an existing shared contact by
//     LinkedIn URL or company + name first
//   - records a give for every shared contact that reached a new client
//   - copies COACH edits (never client edits) from board rows to the shared
//     contact: names, title, email, LinkedIn, company. Only edits made after
//     the shared contact last changed, the latest one winning, never a blank,
//     never over an edit made in the intel area (intel_edited_at)
//   - fills a shared company's empty domain from a coach's board company
//
// WHAT A RUN NEVER DOES: delete. There is no delete statement in this file.
// A contact or company removed from a client's board keeps its shared record,
// its gives and its evidence; added again later, it matches the same record.

import { randomUUID } from "node:crypto"
import type { SupabaseClient } from "@supabase/supabase-js"
import { all, buildPlan, clean, load, norm, type Loaded, type Plan } from "./plan"
import { loadLocationSources, pickLocation } from "./location"

// ── state: what the intel tables hold now ────────────────────────────────────
export type IntelCompany = { id: string; name_norm: string; domain: string | null; intel_edited_at: string | null }
export type IntelContact = { id: string; company_id: string | null; first_name: string; last_name: string; title: string | null
  email: string | null; linkedin_url: string | null; updated_at: string; intel_edited_at: string | null }
export type State = {
  companies: IntelCompany[]
  aliases: { company_id: string; alias_norm: string }[]
  contacts: IntelContact[]
  gives: { contact_id: string; client_profile_id: string | null }[]
  evidence: { signal_application_id: string | null; company_id: string }[]
  appLinks: Map<string, string | null>
  ncoLinks: Map<string, string | null>
  nctLinks: Map<string, string | null>
}

export async function loadState(db: SupabaseClient): Promise<State> {
  const [companies, aliases, contacts, gives, evidence, apps, ncos, ncts] = await Promise.all([
    all<IntelCompany>(db, "intel_companies", "id, name_norm, domain, intel_edited_at"),
    all<{ company_id: string; alias_norm: string }>(db, "intel_company_aliases", "id, company_id, alias_norm"),
    all<IntelContact>(db, "intel_contacts", "id, company_id, first_name, last_name, title, email, linkedin_url, updated_at, intel_edited_at"),
    all<{ contact_id: string; client_profile_id: string | null }>(db, "intel_contact_gives", "id, contact_id, client_profile_id"),
    all<{ signal_application_id: string | null; company_id: string }>(db, "intel_job_evidence", "id, signal_application_id, company_id"),
    all<{ id: string; intel_company_id: string | null }>(db, "signal_applications", "id, intel_company_id"),
    all<{ id: string; intel_company_id: string | null }>(db, "network_companies", "id, intel_company_id"),
    all<{ id: string; intel_contact_id: string | null }>(db, "network_contacts", "id, intel_contact_id"),
  ])
  return {
    companies, aliases, contacts, gives, evidence,
    appLinks: new Map(apps.map((a) => [a.id, a.intel_company_id])),
    ncoLinks: new Map(ncos.map((a) => [a.id, a.intel_company_id])),
    nctLinks: new Map(ncts.map((a) => [a.id, a.intel_contact_id])),
  }
}

// ── operations ───────────────────────────────────────────────────────────────
export type Ops = {
  newCompanies: { id: string; name: string; domain: string | null; board_source: string | null; board_slug: string | null }[]
  aliasRepoints: { alias_norm: string; company_id: string }[]
  newAliases: { company_id: string; alias: string; source: string }[]
  companyEdits: { id: string; patch: { domain: string } }[]
  appLinks: { id: string; company_id: string; relink: boolean }[]
  ncoLinks: { id: string; company_id: string; relink: boolean }[]
  newContacts: { id: string; company_id: string | null; first_name: string; last_name: string; title: string | null; email: string | null; linkedin_url: string | null; source: string }[]
  contactLinks: { id: string; contact_id: string }[]
  contactEdits: { id: string; patch: Partial<Pick<IntelContact, "first_name" | "last_name" | "title" | "email" | "linkedin_url" | "company_id">> }[]
  newGives: { contact_id: string; client_profile_id: string; network_contact_id: string; given_at: string; given_by: string | null; source: string }[]
  newEvidence: { company_id: string; signal_application_id: string; client_profile_id: string; job_title: string | null; company_name: string | null; location: string | null; saved_at: string }[]
  evidenceMoves: { signal_application_id: string; company_id: string }[]
  warnings: string[]
}

export type Counts = {
  companies_created: number; aliases_repointed: number; aliases_created: number; company_domains_filled: number
  saved_jobs_linked: number; saved_jobs_relinked: number; board_companies_linked: number; board_companies_relinked: number
  contacts_created: number; contact_rows_linked: number; contacts_edited: number; gives_created: number
  evidence_created: number; evidence_moved: number; warnings: number
}

export function countOps(o: Ops): Counts {
  return {
    companies_created: o.newCompanies.length, aliases_repointed: o.aliasRepoints.length, aliases_created: o.newAliases.length,
    company_domains_filled: o.companyEdits.length,
    saved_jobs_linked: o.appLinks.filter((x) => !x.relink).length, saved_jobs_relinked: o.appLinks.filter((x) => x.relink).length,
    board_companies_linked: o.ncoLinks.filter((x) => !x.relink).length, board_companies_relinked: o.ncoLinks.filter((x) => x.relink).length,
    contacts_created: o.newContacts.length, contact_rows_linked: o.contactLinks.length, contacts_edited: o.contactEdits.length,
    gives_created: o.newGives.length, evidence_created: o.newEvidence.length, evidence_moved: o.evidenceMoves.length,
    warnings: o.warnings.length,
  }
}

const isCoachAuthored = (r: { created_by_role: string; edited_by_role: string | null }) =>
  r.edited_by_role === "coach" || (r.edited_by_role === null && r.created_by_role === "coach")

// ── diff: pure ───────────────────────────────────────────────────────────────
export function diff(d: Loaded, p: Plan, s: State, newId: () => string = randomUUID): Ops {
  const o: Ops = { newCompanies: [], aliasRepoints: [], newAliases: [], companyEdits: [], appLinks: [], ncoLinks: [],
    newContacts: [], contactLinks: [], contactEdits: [], newGives: [], newEvidence: [], evidenceMoves: [], warnings: [] }

  // Companies: by exact name first (a spelling can point elsewhere, a name
  // cannot), then by any spelling, else new.
  const byAlias = new Map(s.aliases.map((a) => [a.alias_norm, a.company_id]))
  const byNameNorm = new Map(s.companies.map((c) => [c.name_norm, c.id]))
  const ncoById = new Map(d.ncos.map((c) => [c.id, c]))
  const coachDomain = (c: Plan["cos"] extends Map<string, infer C> ? C : never) =>
    c.ncoIds.map((i) => ncoById.get(i)).find((n) => n && n.domain && isCoachAuthored(n))?.domain ?? null
  const companyId = new Map<string, string>()
  for (const c of p.cos.values()) {
    const hit = byNameNorm.get(norm(c.name)) ?? [c.name, ...c.spellings.keys()].map((x) => byAlias.get(norm(x))).find(Boolean)
    if (hit) { companyId.set(c.key, hit); continue }
    const id = newId()
    companyId.set(c.key, id); byNameNorm.set(norm(c.name), id)
    const board = c.namedBoards.size === 1 ? [...c.namedBoards][0].split("|") : null
    o.newCompanies.push({ id, name: c.name, domain: coachDomain(c), board_source: board?.[0] ?? null, board_slug: board?.[1] ?? null })
  }

  // A company's own name always belongs to it.
  for (const c of p.cos.values()) {
    const n = norm(c.name), cid = companyId.get(c.key)!, holder = byAlias.get(n)
    if (n && holder && holder !== cid) { o.aliasRepoints.push({ alias_norm: n, company_id: cid }); byAlias.set(n, cid) }
  }

  // Spellings: the name, every spelling, and employer_aliases spellings that
  // resolve here. One per normalized text; one already held elsewhere stays.
  const taken = new Set<string>()
  const addAlias = (alias: string, key: string, source: string) => {
    const n = norm(alias), cid = companyId.get(key)
    if (!n || !cid || taken.has(n) || byAlias.has(n)) return
    taken.add(n); o.newAliases.push({ company_id: cid, alias, source })
  }
  for (const c of p.cos.values()) {
    addAlias(c.name, c.key, "sync")
    for (const [x, v] of c.spellings) addAlias(x, c.key, v.via === "employer from job link" ? "link" : "sync")
  }
  for (const a of d.aliases) { const k = clean(norm(a.canonical)); if (p.cos.has(k)) addAlias(a.alias, k, "employer_aliases") }

  // Company domain: a new company takes it on insert; fill an existing
  // company's empty one from a coach's board company, unless edited in the
  // intel area.
  const companyById = new Map(s.companies.map((c) => [c.id, c]))
  for (const c of p.cos.values()) {
    const cid = companyId.get(c.key)!, cur = companyById.get(cid)
    if (!cur || cur.domain || cur.intel_edited_at) continue
    const dom = coachDomain(c)
    if (dom) o.companyEdits.push({ id: cid, patch: { domain: dom } })
  }

  // Links: set where empty, re-link where the plan now says another company
  // (a company name was edited). Rows the plan no longer covers keep theirs.
  for (const [id, key] of p.appKey) {
    const cid = companyId.get(key)!, cur = s.appLinks.get(id)
    if (cur !== cid) o.appLinks.push({ id, company_id: cid, relink: !!cur })
  }
  for (const [id, key] of p.ncoKey) {
    const cid = companyId.get(key)!, cur = s.ncoLinks.get(id)
    if (cur !== cid) o.ncoLinks.push({ id, company_id: cid, relink: !!cur })
  }

  // Evidence: a permanent snapshot per linked saved job. A re-link moves it.
  const evidenceOf = new Map(s.evidence.filter((e) => e.signal_application_id).map((e) => [e.signal_application_id!, e.company_id]))
  const appById = new Map(d.apps.map((a) => [a.id, a]))
  for (const [id, key] of p.appKey) {
    const cid = companyId.get(key)!, cur = evidenceOf.get(id), a = appById.get(id)!
    if (!cur) o.newEvidence.push({ company_id: cid, signal_application_id: id, client_profile_id: a.profile_id, job_title: a.job_title, company_name: a.company_name, location: a.location?.trim() || null, saved_at: a.created_at })
    else if (cur !== cid) o.evidenceMoves.push({ signal_application_id: id, company_id: cid })
  }

  // Contacts: an existing shared contact through the rows already linked to
  // it, its LinkedIn URL, or company + name (so a contact removed from a board
  // and added again matches its old record); else new.
  const contactById = new Map(s.contacts.map((c) => [c.id, c]))
  const byLinkedin = new Map(s.contacts.filter((c) => c.linkedin_url).map((c) => [c.linkedin_url!.toLowerCase(), c.id]))
  const nameKey = (companyIdOrNull: string | null, f: string, l: string) => `${companyIdOrNull}|${norm(f)}|${norm(l)}`
  const byName = new Map(s.contacts.filter((c) => c.company_id).map((c) => [nameKey(c.company_id, c.first_name, c.last_name), c.id]))
  const giveKeys = new Set(s.gives.map((g) => `${g.contact_id}|${g.client_profile_id}`))
  const profileIds = new Set(d.profiles.map((x) => x.id))
  for (const g of p.groups) {
    const groupCompany = g.companyKey ? companyId.get(g.companyKey) ?? null : null
    let cid = g.rows.map((r) => s.nctLinks.get(r.id)).find(Boolean) ?? undefined
    cid ??= g.rep.linkedin_url ? byLinkedin.get(g.rep.linkedin_url.toLowerCase()) : undefined
    cid ??= groupCompany ? byName.get(nameKey(groupCompany, g.rep.first_name, g.rep.last_name)) : undefined
    const isNew = !cid
    if (!cid) {
      cid = newId()
      o.newContacts.push({ id: cid, company_id: groupCompany, first_name: g.rep.first_name, last_name: g.rep.last_name,
        title: g.rep.title, email: g.rep.email, linkedin_url: g.rep.linkedin_url, source: "sync" })
      if (g.rep.linkedin_url) byLinkedin.set(g.rep.linkedin_url.toLowerCase(), cid)
      if (groupCompany) byName.set(nameKey(groupCompany, g.rep.first_name, g.rep.last_name), cid)
    }
    for (const r of g.rows) {
      const cur = s.nctLinks.get(r.id)
      if (!cur) o.contactLinks.push({ id: r.id, contact_id: cid })
      else if (cur !== cid) o.warnings.push(`board contact ${r.id} is linked to shared contact ${cur}, its group to ${cid}: left as it is`)
    }

    // Coach edits, after the shared contact last changed, latest wins. Only
    // from rows linked to this shared contact (or about to be): a row linked to
    // another one (its LinkedIn edited to this contact's) must not copy its
    // names over this record.
    const cur = contactById.get(cid)
    if (!isNew && cur && !cur.intel_edited_at) {
      const edit = g.rows
        .filter((r) => (s.nctLinks.get(r.id) ?? cid) === cid)
        .filter((r) => r.edited_by_role === "coach" && r.edited_at && Date.parse(r.edited_at) > Date.parse(cur.updated_at))
        .sort((a, b) => Date.parse(b.edited_at!) - Date.parse(a.edited_at!))[0]
      if (edit) {
        const patch: Ops["contactEdits"][number]["patch"] = {}
        for (const f of ["first_name", "last_name", "title", "email", "linkedin_url"] as const) {
          const v = (edit[f] ?? "").trim()
          if (v && v !== (cur[f] ?? "")) patch[f] = v
        }
        if (patch.linkedin_url) {
          const other = byLinkedin.get(patch.linkedin_url.toLowerCase())
          if (other && other !== cid) { o.warnings.push(`coach edit gives ${cid} the LinkedIn URL of shared contact ${other}: not copied`); delete patch.linkedin_url }
        }
        const editCompany = edit.company_id && p.ncoKey.get(edit.company_id) ? companyId.get(p.ncoKey.get(edit.company_id)!) ?? null : null
        if (editCompany && editCompany !== cur.company_id) patch.company_id = editCompany
        if (Object.keys(patch).length) o.contactEdits.push({ id: cid, patch })
      }
    }

    // Gives: one per contact per client, dated when it reached that board.
    for (const x of g.gives) {
      const k = `${cid}|${x.client}`
      if (giveKeys.has(k)) continue
      giveKeys.add(k)
      o.newGives.push({ contact_id: cid, client_profile_id: x.client, network_contact_id: x.row.id, given_at: x.at,
        given_by: x.row.created_by_role === "coach" && x.row.created_by_id && profileIds.has(x.row.created_by_id) ? x.row.created_by_id : null,
        source: "sync" })
    }
  }
  return o
}

// ── apply: inserts and updates only ──────────────────────────────────────────
const chunks = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n))
async function pool<T>(items: T[], limit: number, fn: (t: T) => Promise<void>) {
  let i = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (i < items.length) await fn(items[i++]) }))
}
const must = <T>(r: { data: T; error: { message: string } | null }, what: string): T => { if (r.error) throw new Error(`${what}: ${r.error.message}`); return r.data }

function byTarget<T extends { id: string }>(rows: T[], target: (r: T) => string): [string, string[]][] {
  const m = new Map<string, string[]>()
  for (const r of rows) { const k = target(r); const l = m.get(k) ?? []; l.push(r.id); m.set(k, l) }
  return [...m]
}

export async function apply(db: SupabaseClient, o: Ops): Promise<void> {
  for (const part of chunks(o.newCompanies, 200)) must(await db.from("intel_companies").insert(part), "insert intel_companies")
  for (const r of o.aliasRepoints)
    must(await db.from("intel_company_aliases").update({ company_id: r.company_id, note: "re-pointed: this is the company's own name" }).eq("alias_norm", r.alias_norm), "re-point alias")
  for (const part of chunks(o.newAliases, 500))
    must(await db.from("intel_company_aliases").upsert(part, { onConflict: "alias_norm", ignoreDuplicates: true }), "insert intel_company_aliases")
  for (const e of o.companyEdits) must(await db.from("intel_companies").update(e.patch).eq("id", e.id).is("domain", null), "fill company domain")

  for (const [table, rows] of [["signal_applications", o.appLinks], ["network_companies", o.ncoLinks]] as const)
    await pool(byTarget(rows, (r) => r.company_id), 8, async ([cid, ids]) => {
      for (const part of chunks(ids, 200)) must(await db.from(table).update({ intel_company_id: cid }).in("id", part), `link ${table}`)
    })

  for (const part of chunks(o.newEvidence, 500))
    must(await db.from("intel_job_evidence").upsert(part, { onConflict: "signal_application_id", ignoreDuplicates: true }), "insert intel_job_evidence")
  await pool(byTarget(o.evidenceMoves.map((m) => ({ id: m.signal_application_id, company_id: m.company_id })), (r) => r.company_id), 8, async ([cid, ids]) => {
    for (const part of chunks(ids, 200)) must(await db.from("intel_job_evidence").update({ company_id: cid }).in("signal_application_id", part), "move evidence")
  })

  for (const part of chunks(o.newContacts, 200)) must(await db.from("intel_contacts").insert(part), "insert intel_contacts")
  await pool(byTarget(o.contactLinks, (r) => r.contact_id), 8, async ([cid, ids]) => {
    for (const part of chunks(ids, 200))
      must(await db.from("network_contacts").update({ intel_contact_id: cid }).in("id", part).is("intel_contact_id", null), "link network_contacts")
  })
  await pool(o.contactEdits, 8, async (e) => { must(await db.from("intel_contacts").update(e.patch).eq("id", e.id).is("intel_edited_at", null), "copy coach edit") })
  for (const part of chunks(o.newGives, 500))
    must(await db.from("intel_contact_gives").upsert(part, { onConflict: "contact_id,client_profile_id", ignoreDuplicates: true }), "insert intel_contact_gives")
}

// ── one sync ─────────────────────────────────────────────────────────────────
export type Totals = { companies: number; aliases: number; contacts: number; gives: number; evidence: number }
export const totalsOf = (s: State): Totals =>
  ({ companies: s.companies.length, aliases: s.aliases.length, contacts: s.contacts.length, gives: s.gives.length, evidence: s.evidence.length })

/**
 * New evidence gets its location by the rule in lib/intel/location.ts: the
 * saved job's own location, else the JobFit city, else the job queue posting,
 * else "Remote". diff() stays pure and sets the first; this reads the rest.
 */
export async function locateEvidence(db: SupabaseClient, d: Loaded, o: Ops): Promise<void> {
  if (!o.newEvidence.length) return
  const appById = new Map(d.apps.map((a) => [a.id, a]))
  const src = await loadLocationSources(db, o.newEvidence.map((e) => appById.get(e.signal_application_id)!))
  for (const e of o.newEvidence) e.location = pickLocation(src.get(e.signal_application_id)!)
}

export type SyncResult = { counts: Counts; before: Totals; after: Totals; warnings: string[]; ops: Ops; loaded: Loaded; plan: Plan }

/** Load, plan, diff and (unless dryRun) apply. `after` is re-read from the database. */
export async function syncIntel(db: SupabaseClient, opts: { dryRun?: boolean } = {}): Promise<SyncResult> {
  const loaded = await load(db)
  const plan = buildPlan(loaded)
  const state = await loadState(db)
  const ops = diff(loaded, plan, state)
  await locateEvidence(db, loaded, ops)
  if (!opts.dryRun) await apply(db, ops)
  const after = opts.dryRun ? totalsOf(state) : totalsOf(await loadState(db))
  return { counts: countOps(ops), before: totalsOf(state), after, warnings: ops.warnings, ops, loaded, plan }
}
