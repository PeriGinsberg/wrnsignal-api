// lib/intel/add.ts
//
// Intel "Add without a client": a coach adds a company, a contact or a job
// straight into Intel, kept for future clients. Used by POST
// /api/coach/intel/add. Columns from 20261225_intel_add_without_client.sql.
//
// COMPANY LOOKUP IS THE SYNC'S. A typed name is compared the way the nightly
// sync compares names (lib/intel/plan.ts norm + clean, then employer_aliases):
// a company's name or any of its spellings (intel_company_aliases) that comes
// out the same is a match, followed through merges to the company kept. So a
// coach's "Capital One, N.A." finds Capital One, and a later client save of the
// coach's spelling links to the coach's company instead of making another.
//
// CONTACT DUPLICATES ARE THE SYNC'S AND PUSH'S: same LinkedIn URL, else same
// company + first and last name (lib/intel/push.ts matchIntelContact).
//
// The sync never touches these rows: it only writes rows that come from client
// data, and never deletes. intel_edited_at is set so a later board edit is
// never copied over what the coach entered.

import type { SupabaseClient } from "@supabase/supabase-js"
import { all, clean, norm } from "./plan"
import { isJunkName } from "./names"
import { METROS } from "./regions"
import { matchIntelContact } from "./push"

export class AddError extends Error {}

const must = <T>(r: { data: T; error: { message: string; code?: string } | null }, what: string): NonNullable<T> => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`)
  if (r.data == null) throw new Error(`${what}: no row`)
  return r.data as NonNullable<T>
}

// ── companies ─────────────────────────────────────────────────────────────────
export type LookupCompany = { id: string; name: string; name_norm: string; domain: string | null; merged_into_id: string | null; status: string }
export type CompanyMatch = { id: string; name: string; domain: string | null }

/** Existing companies a typed name stands for, as the sync would match it. Pure. */
export function companyMatches(name: string, cos: LookupCompany[], aliases: { alias_norm: string; company_id: string }[],
  employerAliases: { alias: string; canonical: string }[]): CompanyMatch[] {
  const k2 = norm(name)
  if (!k2) return []
  const aliasKey = new Map(employerAliases.map((a) => [clean(norm(a.alias)), clean(norm(a.canonical))]))
  const k3 = clean(k2)
  const keys = new Set([k3, aliasKey.get(k3) ?? k3].filter(Boolean))
  const same = (n: string) => n === k2 || keys.has(clean(n)) || keys.has(aliasKey.get(clean(n)) ?? "")
  const byId = new Map(cos.map((c) => [c.id, c]))
  const root = (id: string) => { let c = byId.get(id); for (let i = 0; i < 10 && c?.merged_into_id; i++) c = byId.get(c.merged_into_id); return c }
  const hits = new Map<string, CompanyMatch>()
  const add = (id: string) => { const c = root(id); if (c && c.status === "active") hits.set(c.id, { id: c.id, name: c.name, domain: c.domain }) }
  for (const c of cos) if (same(c.name_norm)) add(c.id)
  for (const a of aliases) if (same(a.alias_norm)) add(a.company_id)
  return [...hits.values()]
}

export async function findCompanies(sb: SupabaseClient, name: string): Promise<CompanyMatch[]> {
  const [cos, aliases, employerAliases] = await Promise.all([
    all<LookupCompany>(sb, "intel_companies", "id, name, name_norm, domain, merged_into_id, status"),
    all<{ alias_norm: string; company_id: string }>(sb, "intel_company_aliases", "id, alias_norm, company_id"),
    all<{ alias: string; canonical: string }>(sb, "employer_aliases", "id, alias, canonical"),
  ])
  return companyMatches(name, cos, aliases, employerAliases)
}

/** "https://www.Acme.com/careers" -> "acme.com"; "" -> null; not a domain -> AddError. */
export function cleanDomain(raw: string | null | undefined): string | null {
  const t = (raw ?? "").trim().toLowerCase()
  if (!t) return null
  const host = t.replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0].replace(/:\d+$/, "")
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(host)) throw new AddError(`"${raw}" is not a website or domain`)
  return host
}

export async function createCompany(sb: SupabaseClient, p: { name: string; domain?: string | null; metro?: string | null; by: string }): Promise<CompanyMatch> {
  const name = p.name.trim().replace(/\s+/g, " ")
  if (!name) throw new AddError("Enter a company name")
  if (isJunkName(name)) throw new AddError(`"${name}" doesn't look like a company name`)
  const metro = p.metro?.trim() || null
  if (metro && !(METROS as readonly string[]).includes(metro)) throw new AddError(`Unknown metro "${metro}"`)
  const domain = cleanDomain(p.domain)
  const row = must(await sb.from("intel_companies").insert({
    name, domain, coach_metro: metro, source: "coach", added_by: p.by, intel_edited_at: new Date().toISOString(),
  }).select("id, name, domain").single(), "insert intel_companies")
  return row
}

/** The company kept after merges; AddError when it doesn't exist or is hidden. */
async function liveCompany(sb: SupabaseClient, id: string): Promise<{ id: string; name: string }> {
  let cur = id
  for (let i = 0; i < 10; i++) {
    const { data, error } = await sb.from("intel_companies").select("id, name, merged_into_id, status").eq("id", cur).maybeSingle()
    if (error) throw new Error(`intel_companies: ${error.message}`)
    if (!data) throw new AddError("That company no longer exists")
    if (!data.merged_into_id) {
      if (data.status !== "active") throw new AddError(`${data.name} is hidden from Intel`)
      return data
    }
    cur = data.merged_into_id
  }
  throw new Error(`intel_companies: merge chain too long at ${id}`)
}

// ── contacts ──────────────────────────────────────────────────────────────────
export type ContactIn = { companyId: string; first_name: string; last_name: string; title?: string | null; email?: string | null; linkedin_url?: string | null }
export type ExistingContact = { id: string; first_name: string; last_name: string; title: string | null; company_id: string | null }
export type ContactResult = { status: "added"; id: string } | { status: "exists"; contact: ExistingContact & { company: string | null } }

const opt = (v: string | null | undefined) => v?.trim() || null

export async function addContact(sb: SupabaseClient, p: ContactIn & { by: string }): Promise<ContactResult> {
  const first = p.first_name.trim(), last = p.last_name.trim()
  if (!first || !last) throw new AddError("Enter a first and last name")
  const co = await liveCompany(sb, p.companyId)
  const linkedin = opt(p.linkedin_url)
  const existing = async (id: string): Promise<ContactResult> => {
    const c = must(await sb.from("intel_contacts").select("id, first_name, last_name, title, company_id").eq("id", id).single(), "intel_contacts")
    const name = c.company_id ? (await sb.from("intel_companies").select("name").eq("id", c.company_id).maybeSingle()).data?.name ?? null : null
    return { status: "exists", contact: { ...c, company: name } }
  }
  const dup = await matchIntelContact(sb, { linkedin_url: linkedin, intelCompanyId: co.id, first_name: first, last_name: last })
  if (dup) return existing(dup)
  const now = new Date().toISOString()
  const ins = await sb.from("intel_contacts").insert({
    company_id: co.id, first_name: first, last_name: last, title: opt(p.title), email: opt(p.email), linkedin_url: linkedin,
    source: "coach", verified_at: now, intel_edited_at: now,
  }).select("id").single()
  if (ins.error?.code === "23505" && linkedin) {
    // the same LinkedIn URL spelled differently than the lookup caught (uq_intel_contacts_linkedin)
    const again = await matchIntelContact(sb, { linkedin_url: linkedin, intelCompanyId: null, first_name: first, last_name: last })
    if (again) return existing(again)
  }
  return { status: "added", id: must(ins, "insert intel_contacts").id }
}

// ── jobs ──────────────────────────────────────────────────────────────────────
export type JobIn = { companyId: string; title: string; url: string; location?: string | null; description?: string | null }

/** A web address, or AddError. */
export function cleanUrl(raw: string): string {
  const t = raw.trim()
  try {
    const u = new URL(t)
    if (u.protocol === "http:" || u.protocol === "https:") return u.toString()
  } catch { /* falls through */ }
  throw new AddError("Enter the posting's web address (starting with https://)")
}

export async function addJob(sb: SupabaseClient, p: JobIn & { by: string }): Promise<{ id: string }> {
  const title = p.title.trim()
  if (!title) throw new AddError("Enter the job title")
  const url = cleanUrl(p.url)
  const co = await liveCompany(sb, p.companyId)
  const row = must(await sb.from("intel_job_evidence").insert({
    company_id: co.id, job_title: title, company_name: co.name, location: opt(p.location), saved_at: new Date().toISOString(),
    url, board_description: opt(p.description), source: "coach", added_by: p.by,
  }).select("id").single(), "insert intel_job_evidence")
  return row
}
