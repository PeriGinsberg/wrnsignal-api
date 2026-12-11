// app/api/coach/intel/companies/[companyId]/route.ts
//
// GET: one shared company for its Company Intel page. Header facts, every
// spelling, the evidence (saved jobs we have proof of, kept even after a
// client deletes the job) and its contacts with who they were given to.
// Client names are joined here; a deleted client reads "Former client".
// A merged company answers { mergedInto } so the page can follow it.
import { type NextRequest } from "next/server"
import { corsOptionsResponse, withCorsJson } from "../../../../_lib/cors"
import { HttpError } from "@/lib/match/jobQueue"
import { fail, intelCaller, rowsWhere } from "../../_shared"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export type IntelCompanyPage = {
  company: { id: string; name: string; domain: string | null; board_source: string | null; board_slug: string | null; industry: string[]; metro: string | null; byCoach: boolean }
  spellings: string[]
  evidence: { id: string; job_title: string | null; company_name: string | null; location: string | null; saved_at: string; client: string; title_only: boolean }[]
  contacts: {
    id: string; first_name: string; last_name: string; title: string | null; email: string | null; linkedin_url: string | null
    role_tag: string | null; verified_at: string | null; gives: { client: string; given_at: string }[]
  }[]
}

export async function OPTIONS(req: NextRequest) {
  return corsOptionsResponse(req.headers.get("origin"))
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ companyId: string }> }) {
  try {
    const { sb } = await intelCaller(req)
    const { companyId } = await params
    if (!/^[0-9a-f-]{36}$/i.test(companyId)) throw new HttpError(400, "Bad company id")
    const { data: co, error } = await sb.from("intel_companies")
      .select("id, name, domain, board_source, board_slug, industry_tags, merged_into_id, status, coach_metro, source").eq("id", companyId).maybeSingle()
    if (error) throw new Error(`intel_companies: ${error.message}`)
    if (!co || co.status === "dropped") throw new HttpError(404, "No such company")
    if (co.merged_into_id) return withCorsJson(req, { ok: true, mergedInto: co.merged_into_id })

    // Companies merged into this one (merges are a pointer) bring their rows
    // and their names as spellings.
    const ids = [companyId], mergedNames: string[] = []
    for (let level = [companyId]; level.length && ids.length < 200;) {
      const m = await rowsWhere<{ id: string; name: string }>(sb, "intel_companies", "id, name", "merged_into_id", level)
      const next = m.filter((x) => !ids.includes(x.id))
      ids.push(...next.map((x) => x.id)); mergedNames.push(...next.map((x) => x.name))
      level = next.map((x) => x.id)
    }
    const [aliases, evidence, contacts] = await Promise.all([
      rowsWhere<{ alias: string }>(sb, "intel_company_aliases", "id, alias", "company_id", ids),
      rowsWhere<{ id: string; job_title: string | null; company_name: string | null; location: string | null; saved_at: string; client_profile_id: string | null; title_only: boolean | null; source: string }>(
        sb, "intel_job_evidence", "id, job_title, company_name, location, saved_at, client_profile_id, title_only, source", "company_id", ids),
      rowsWhere<IntelCompanyPage["contacts"][number]>(sb, "intel_contacts",
        "id, first_name, last_name, title, email, linkedin_url, role_tag, verified_at", "company_id", ids),
    ])
    const gives = await rowsWhere<{ contact_id: string; client_profile_id: string | null; given_at: string }>(
      sb, "intel_contact_gives", "id, contact_id, client_profile_id, given_at", "contact_id", contacts.map((c) => c.id))
    const clientIds = [...new Set([...evidence, ...gives].map((r) => r.client_profile_id).filter((x): x is string => !!x))]
    const names = new Map((await rowsWhere<{ id: string; name: string | null; email: string | null }>(
      sb, "client_profiles", "id, name, email", "id", clientIds)).map((p) => [p.id, p.name?.trim() || p.email || "Unnamed client"]))
    const who = (id: string | null) => (id && names.get(id)) || "Former client"

    const byContact = new Map<string, { client: string; given_at: string }[]>()
    for (const g of gives) byContact.set(g.contact_id, [...(byContact.get(g.contact_id) ?? []), { client: who(g.client_profile_id), given_at: g.given_at }])

    const page: IntelCompanyPage = {
      company: { id: co.id, name: co.name, domain: co.domain, board_source: co.board_source, board_slug: co.board_slug, industry: co.industry_tags ?? [], metro: co.coach_metro, byCoach: co.source === "coach" },
      spellings: [...new Set([...aliases.map((a) => a.alias.trim()), ...mergedNames])].filter((a) => a && a !== co.name).sort((a, b) => a.localeCompare(b)),
      evidence: evidence
        .map((e) => ({ id: e.id, job_title: e.job_title, company_name: e.company_name, location: e.location, saved_at: e.saved_at, client: e.source === "coach" ? "Added by coach" : who(e.client_profile_id), title_only: e.title_only === true }))
        .sort((a, b) => b.saved_at.localeCompare(a.saved_at)),
      contacts: contacts
        .map((c) => ({ ...c, gives: (byContact.get(c.id) ?? []).sort((a, b) => b.given_at.localeCompare(a.given_at)) }))
        .sort((a, b) => `${a.last_name} ${a.first_name}`.localeCompare(`${b.last_name} ${b.first_name}`)),
    }
    return withCorsJson(req, { ok: true, ...page })
  } catch (err) {
    return fail(req, err)
  }
}
