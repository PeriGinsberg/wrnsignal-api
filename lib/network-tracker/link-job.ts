// lib/network-tracker/link-job.ts
//
// The JobFit bar's Networking stop: put this job's company on the client's
// board and link the job to it, without asking unless the answer is unclear.
//
//   already linked           nothing to do, return that company
//   same name, or a saved    link to it
//   other name (alias)
//   looks like one or more   ask: Match or Create new, the import's question
//   companies on the board   and the import's rules (company-similarity.ts).
//                            A match saves the job's spelling as an alias, so
//                            the same name is asked once, not once per job
//   nothing like it          create it and link
//   no company on the job    say so
//
// Never links on a guess: a look-alike is only ever a question. The write
// itself goes through linkApplicationToCompany, the one path to a link.

import type { SupabaseClient } from "@supabase/supabase-js"
import { matchOrCreateCompany } from "./company"
import { similarCompanyName } from "./company-similarity"
import { linkApplicationToCompany } from "./link-application"

type BoardCompany = { id: string; name: string; aliases?: string[] | null }
type CompanyRef = { id: string; name: string }

export type NameMatch =
  | { kind: "match"; company: CompanyRef }
  | { kind: "ask"; suggestions: CompanyRef[] }
  | { kind: "new" }

export type LinkJobResult =
  | { state: "linked"; company: CompanyRef; created: boolean; jobTitle: string | null }
  | { state: "choose"; name: string; suggestions: CompanyRef[]; jobTitle: string | null }
  | { state: "no_company"; jobTitle: string | null }

export type LinkJobOutcome =
  | { ok: true; value: LinkJobResult }
  | { ok: false; status: 400 | 403 | 404 | 500; error: string }

const lc = (s: string | null | undefined) => (s ?? "").trim().toLowerCase()

/** Name first, then a saved alias, then look-alikes as a question. */
export function matchCompanyName(name: string, companies: BoardCompany[]): NameMatch {
  const ref = (c: BoardCompany): CompanyRef => ({ id: c.id, name: c.name })
  const exact =
    companies.find((c) => lc(c.name) === lc(name)) ??
    companies.find((c) => (c.aliases ?? []).some((a) => lc(a) === lc(name)))
  if (exact) return { kind: "match", company: ref(exact) }

  const suggestions = companies
    .filter((c) => [c.name, ...(c.aliases ?? [])].some((n) => similarCompanyName(name, n)))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 5)
    .map(ref)
  return suggestions.length ? { kind: "ask", suggestions } : { kind: "new" }
}

export async function linkJobToCompany(
  supabase: SupabaseClient,
  profileId: string,
  input: {
    applicationId: string
    /** The answer to a "choose" result: a board company's id, or "create". */
    choice?: string | null
    /** False for a coach with view-only access: they can open a linked job. */
    canWrite: boolean
    createdBy: { created_by_role: "client" | "coach"; created_by_id: string }
  },
): Promise<LinkJobOutcome> {
  const applicationId = input.applicationId.trim()
  if (!applicationId) return { ok: false, status: 400, error: "application_id is required" }

  const { data: app, error: appErr } = await supabase
    .from("signal_applications")
    .select("id, profile_id, job_title, company_name, company_id")
    .eq("id", applicationId)
    .maybeSingle()
  if (appErr) return { ok: false, status: 500, error: `Application lookup failed: ${appErr.message}` }
  if (!app) return { ok: false, status: 404, error: "We couldn't find that job." }
  if (app.profile_id !== profileId) return { ok: false, status: 403, error: "Not authorized" }

  const { data: rows, error: coErr } = await supabase
    .from("network_companies")
    .select("id, name, aliases")
    .eq("client_profile_id", profileId)
  // A failed read must not look like an empty board, or it creates duplicates.
  if (coErr) return { ok: false, status: 500, error: `Company lookup failed: ${coErr.message}` }
  const companies = (rows ?? []) as BoardCompany[]
  const jobTitle = (app.job_title as string | null)?.trim() || null

  const linked = companies.find((c) => c.id === app.company_id)
  if (linked) {
    return { ok: true, value: { state: "linked", company: { id: linked.id, name: linked.name }, created: false, jobTitle } }
  }

  const name = ((app.company_name as string | null) ?? "").trim()
  if (!name) return { ok: true, value: { state: "no_company", jobTitle } }
  if (!input.canWrite) {
    return { ok: false, status: 403, error: "This job isn't linked to a company yet, and linking it needs full access to this client." }
  }

  const found = matchCompanyName(name, companies)
  let companyId: string
  let created = false
  let saveAliasOn: BoardCompany | null = null

  if (found.kind === "match") {
    companyId = found.company.id
  } else if (found.kind === "ask" && input.choice !== "create") {
    // An answer naming a company that is not on this board is no answer.
    const chosen = companies.find((c) => c.id === input.choice)
    if (!chosen) return { ok: true, value: { state: "choose", name, suggestions: found.suggestions, jobTitle } }
    companyId = chosen.id
    saveAliasOn = chosen
  } else {
    companyId = await matchOrCreateCompany(supabase, profileId, name, input.createdBy)
    created = true
  }

  const out = await linkApplicationToCompany(supabase, profileId, { applicationId, companyId })
  if (!out.ok) return out

  if (saveAliasOn) {
    // Best effort: the job is linked correctly either way.
    const { error } = await supabase
      .from("network_companies")
      .update({ aliases: [...(saveAliasOn.aliases ?? []), name] })
      .eq("id", saveAliasOn.id)
      .eq("client_profile_id", profileId)
    if (error) console.warn("[link-job] alias not saved:", saveAliasOn.id, error.message)
  }

  return { ok: true, value: { state: "linked", company: { id: companyId, name: out.companyName ?? name }, created, jobTitle } }
}
