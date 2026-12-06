// lib/intel/push.ts
//
// Networking push (part 1): a coach puts a shared contact (intel_contacts), or a
// shared company, onto one client's networking board, and the give is recorded
// at once. Used by POST /api/coach/intel/push (the Intel company page) and by
// POST /api/network/contacts when a coach adds a contact by hand.
//
// THE MATCH IS THE SYNC'S (lib/intel/sync.ts diff): a shared contact by LinkedIn
// URL (lowercased), else by shared company + first and last name (norm). The
// company is the board company's shared link if it has one, else the shared
// company whose name or a spelling normalizes to the same text.
//
// NO DOUBLE COUNT. Every board row this file creates or matches is linked to its
// shared contact (network_contacts.intel_contact_id), and the give names that
// row. The nightly sync finds a linked row's shared contact through the link and
// skips a contact|client pair that already has a give; the unique index on
// intel_contact_gives (contact_id, client_profile_id) backs that up.
//
// 2-IN-90 IS WARN ONLY. pushContact and the coach add return the gives to other
// clients and the date the contact frees up; the caller asks the coach and
// sends confirm. A confirmed push past the limit still records its give.

import type { SupabaseClient } from "@supabase/supabase-js"
import { norm } from "./plan"
import { giveStatus } from "./view"

export type GiveHolder = { client: string; given_at: string }
export type GiveWarning = { contact: string; holders: GiveHolder[]; recent: number; freeOn: string | null }
export type Creator = { created_by_role: "client" | "coach"; created_by_id: string }

/** A literal for ilike: escapes the LIKE wildcards. */
export const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`)
const esc = likeEscape
const must = <T>(r: { data: T; error: { message: string; code?: string } | null }, what: string): NonNullable<T> => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`)
  if (r.data == null) throw new Error(`${what}: no row`)
  return r.data as NonNullable<T>
}

/** The shared company a board company name stands for, as the sync decides it. */
export async function intelCompanyFor(sb: SupabaseClient, name: string | null, networkCompanyId: string | null): Promise<string | null> {
  if (networkCompanyId) {
    const { data } = await sb.from("network_companies").select("intel_company_id").eq("id", networkCompanyId).maybeSingle()
    if (data?.intel_company_id) return data.intel_company_id
  }
  const n = norm(name)
  if (!n) return null
  const byName = must(await sb.from("intel_companies").select("id").eq("name_norm", n).limit(1), "intel_companies")
  if (byName?.[0]) return byName[0].id
  const byAlias = must(await sb.from("intel_company_aliases").select("company_id").eq("alias_norm", n).limit(1), "intel_company_aliases")
  return byAlias?.[0]?.company_id ?? null
}

/** The shared contact a person is, by the sync's rule: LinkedIn, else company + name. */
export async function matchIntelContact(sb: SupabaseClient, p: { linkedin_url: string | null; intelCompanyId: string | null; first_name: string; last_name: string }): Promise<string | null> {
  const li = p.linkedin_url?.trim()
  if (li) {
    const rows = must(await sb.from("intel_contacts").select("id, linkedin_url").ilike("linkedin_url", esc(li)), "intel_contacts")
    const hit = (rows ?? []).find((r) => r.linkedin_url?.toLowerCase() === li.toLowerCase())
    if (hit) return hit.id
  }
  if (!p.intelCompanyId) return null
  const rows = must(await sb.from("intel_contacts").select("id, first_name, last_name").eq("company_id", p.intelCompanyId), "intel_contacts")
  return (rows ?? []).find((r) => norm(r.first_name) === norm(p.first_name) && norm(r.last_name) === norm(p.last_name))?.id ?? null
}

/** Who already has this contact (every client but this one) and where it stands against 2-in-90. */
export async function giveCheck(sb: SupabaseClient, contactId: string, clientId: string, now = Date.now()): Promise<GiveWarning & { atLimit: boolean; alreadyGiven: boolean }> {
  const [c, gives] = await Promise.all([
    sb.from("intel_contacts").select("first_name, last_name").eq("id", contactId).single(),
    sb.from("intel_contact_gives").select("client_profile_id, given_at").eq("contact_id", contactId).order("given_at", { ascending: false }),
  ])
  const rows = must(gives, "intel_contact_gives") ?? []
  const others = rows.filter((g) => g.client_profile_id !== clientId)
  const ids = [...new Set(others.map((g) => g.client_profile_id).filter((x): x is string => !!x))]
  const profiles = ids.length ? must(await sb.from("client_profiles").select("id, name, email").in("id", ids), "client_profiles") ?? [] : []
  const name = new Map(profiles.map((p) => [p.id, p.name?.trim() || p.email || "Unnamed client"]))
  const st = giveStatus(others.map((g) => g.given_at), now)
  return {
    contact: c.data ? `${c.data.first_name} ${c.data.last_name}` : "This contact",
    holders: others.map((g) => ({ client: (g.client_profile_id && name.get(g.client_profile_id)) || "Former client", given_at: g.given_at })),
    recent: st.recent, freeOn: st.freeOn, atLimit: st.atLimit,
    alreadyGiven: rows.some((g) => g.client_profile_id === clientId),
  }
}

/** Record a give now. A second give for the same contact and client is ignored (unique index). */
export async function recordGive(sb: SupabaseClient, g: { contactId: string; clientId: string; networkContactId: string; givenBy: string }) {
  const { error } = await sb.from("intel_contact_gives").upsert(
    { contact_id: g.contactId, client_profile_id: g.clientId, network_contact_id: g.networkContactId, given_at: new Date().toISOString(), given_by: g.givenBy, source: "send" },
    { onConflict: "contact_id,client_profile_id", ignoreDuplicates: true },
  )
  if (error) throw new Error(`insert intel_contact_gives: ${error.message}`)
}

/** The root of a merged company chain. */
async function rootCompany(sb: SupabaseClient, id: string) {
  let cur = id
  for (let i = 0; i < 10; i++) {
    const c = must(await sb.from("intel_companies").select("id, name, domain, merged_into_id").eq("id", cur).single(), "intel_companies")
    if (!c.merged_into_id) return c
    cur = c.merged_into_id
  }
  throw new Error(`intel_companies: merge chain too long at ${id}`)
}

/** The client's board company for a shared company: linked to it, else the same name; created if missing (unless create is false). */
export async function boardCompanyFor(sb: SupabaseClient, clientId: string, intelCompanyId: string, by: Creator, create: false): Promise<{ id: string; created: boolean; name: string } | null>
export async function boardCompanyFor(sb: SupabaseClient, clientId: string, intelCompanyId: string, by: Creator, create?: true): Promise<{ id: string; created: boolean; name: string }>
export async function boardCompanyFor(sb: SupabaseClient, clientId: string, intelCompanyId: string, by: Creator, create = true): Promise<{ id: string; created: boolean; name: string } | null> {
  const co = await rootCompany(sb, intelCompanyId)
  const linked = must(await sb.from("network_companies").select("id, intel_company_id")
    .eq("client_profile_id", clientId).in("intel_company_id", [...new Set([co.id, intelCompanyId])]).limit(1), "network_companies")
  if (linked?.[0]) return { id: linked[0].id, created: false, name: co.name }
  const find = async () => {
    const rows = must(await sb.from("network_companies").select("id, name").eq("client_profile_id", clientId).ilike("name", esc(co.name)), "network_companies")
    return (rows ?? []).find((r) => r.name.toLowerCase() === co.name.toLowerCase())?.id ?? null
  }
  const same = await find()
  if (same) {
    // the sync would link it to this company tonight; link it now so the contact row matches
    await sb.from("network_companies").update({ intel_company_id: co.id }).eq("id", same).is("intel_company_id", null)
    return { id: same, created: false, name: co.name }
  }
  if (!create) return null
  const ins = await sb.from("network_companies")
    .insert({ client_profile_id: clientId, name: co.name, ...(co.domain ? { domain: co.domain } : {}), intel_company_id: co.id, ...by })
    .select("id").single()
  if (ins.error?.code === "23505") { const again = await find(); if (again) return { id: again, created: false, name: co.name } }
  return { id: must(ins, "insert network_companies").id, created: true, name: co.name }
}

export type PushResult =
  | { status: "added"; networkContactId: string; companyCreated: boolean; overLimit: boolean }
  | { status: "already"; networkContactId: string }
  | { status: "needs_confirm"; warning: GiveWarning }

/** Put a shared contact (and its company, if missing) on a client's board, and record the give. */
export async function pushContact(sb: SupabaseClient, p: { contactId: string; clientId: string; by: Creator; confirm: boolean }): Promise<PushResult> {
  const ct = must(await sb.from("intel_contacts").select("id, company_id, first_name, last_name, title, email, linkedin_url").eq("id", p.contactId).single(), "intel_contacts")
  // look the company up without creating it, so a push that stops at the warning leaves the board as it was
  const existing = ct.company_id ? await boardCompanyFor(sb, p.clientId, ct.company_id, p.by, false) : null

  // Already on this board: linked to this contact, same LinkedIn, or same name at the same company.
  const onBoard = must(await sb.from("network_contacts").select("id, first_name, last_name, company_id, linkedin_url, intel_contact_id")
    .eq("client_profile_id", p.clientId), "network_contacts") ?? []
  const li = ct.linkedin_url?.toLowerCase()
  const dup = onBoard.find((r) => r.intel_contact_id === ct.id)
    ?? (li ? onBoard.find((r) => r.linkedin_url?.toLowerCase() === li) : undefined)
    ?? onBoard.find((r) => (r.company_id ?? null) === (existing?.id ?? null) && r.first_name.toLowerCase() === ct.first_name.toLowerCase() && r.last_name.toLowerCase() === ct.last_name.toLowerCase())
  if (dup) {
    if (!dup.intel_contact_id) await sb.from("network_contacts").update({ intel_contact_id: ct.id }).eq("id", dup.id).is("intel_contact_id", null)
    return { status: "already", networkContactId: dup.id }
  }

  const check = await giveCheck(sb, ct.id, p.clientId)
  if (check.atLimit && !p.confirm) return { status: "needs_confirm", warning: { contact: check.contact, holders: check.holders, recent: check.recent, freeOn: check.freeOn } }
  const company = existing ?? (ct.company_id ? await boardCompanyFor(sb, p.clientId, ct.company_id, p.by) : null)

  const ins = await sb.from("network_contacts").insert({
    client_profile_id: p.clientId, ...p.by, company_id: company?.id ?? null, intel_contact_id: ct.id,
    first_name: ct.first_name, last_name: ct.last_name, title: ct.title, email: ct.email, linkedin_url: ct.linkedin_url,
  }).select("id").single()
  if (ins.error?.code === "23505") {
    // same name on the board under a different spelling of the company, or a race: treat as already there
    const again = must(await sb.from("network_contacts").select("id").eq("client_profile_id", p.clientId)
      .ilike("first_name", esc(ct.first_name)).ilike("last_name", esc(ct.last_name)).limit(1), "network_contacts")
    if (again?.[0]) return { status: "already", networkContactId: again[0].id }
  }
  const row = must(ins, "insert network_contacts")
  await recordGive(sb, { contactId: ct.id, clientId: p.clientId, networkContactId: row.id, givenBy: p.by.created_by_id })
  return { status: "added", networkContactId: row.id, companyCreated: !!company?.created, overLimit: check.atLimit }
}
