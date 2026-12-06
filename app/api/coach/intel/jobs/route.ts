// app/api/coach/intel/jobs/route.ts
//
// GET: the Intel Jobs view. Every saved job (intel_job_evidence) on a shown
// company, grouped into one row per job by lib/intel/jobs.ts (same company +
// same title, or the same posting link). Each row carries what the Company
// Intel filters need (lib/intel/filters.ts: role, region, metro and saved since
// per save; industry and contacts from the company) and whether a coach marked
// the posting Closed (intel_job_closed), and the names of the clients who saved
// each job (clientNames, for the Client filter). A job a coach added in Intel
// (source 'coach', 20261222) has its own link (url) and no client: byCoach. One response; the page filters, sorts
// and pages in the browser. Same allowlist as Company Intel.
import { type NextRequest } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { corsOptionsResponse, withCorsJson } from "../../../_lib/cors"
import { all } from "@/lib/intel/plan"
import { groupJobs, type IntelJob, type JobSave } from "@/lib/intel/jobs"
import { filterRole } from "@/lib/intel/filters"
import { readOnlyPreview } from "@/lib/readOnlyPreview"
import { fail, intelCaller, rowsWhere } from "../_shared"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

export type IntelJobRow = Omit<IntelJob, "companyId"> & {
  company: { id: string; name: string }
  industry: string[]
  contacts: number
  closed: boolean
  search: string
  metro: string | null // the company's coach-set metro, for the Metro filter
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()

// intel_job_closed is keyed by evidence_id (no id column for all() to page on)
async function closedSaves(sb: SupabaseClient): Promise<{ evidence_id: string }[]> {
  const out: { evidence_id: string }[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from("intel_job_closed").select("evidence_id").order("evidence_id").range(from, from + 999)
    // a read-only preview of prod runs before the table reaches prod: none closed
    if (error && readOnlyPreview() && /intel_job_closed|PGRST205|42P01/.test(`${error.code} ${error.message}`)) return []
    if (error) throw new Error(`intel_job_closed: ${error.message}`)
    out.push(...(data ?? []))
    if (!data || data.length < 1000) return out
  }
}

export async function OPTIONS(req: NextRequest) {
  return corsOptionsResponse(req.headers.get("origin"))
}

export async function GET(req: NextRequest) {
  try {
    const { sb } = await intelCaller(req)
    const [cos, evidence, contacts, closed] = await Promise.all([
      all<{ id: string; name: string; industry_tags: string[] | null; merged_into_id: string | null; status: string; coach_metro: string | null }>(
        sb, "intel_companies", "id, name, industry_tags, merged_into_id, status, coach_metro"),
      all<{ id: string; company_id: string; signal_application_id: string | null; client_profile_id: string | null; job_title: string | null; saved_at: string; location: string | null; ai_cities: string[] | null; work_mode: string | null; role_tag: string | null; title_only: boolean | null; url: string | null; source: string }>(
        sb, "intel_job_evidence", "id, company_id, signal_application_id, client_profile_id, job_title, saved_at, location, ai_cities, work_mode, role_tag, title_only, url, source"),
      all<{ company_id: string | null }>(sb, "intel_contacts", "id, company_id"),
      closedSaves(sb),
    ])
    // the link lives on the saved job (signal_applications); a deleted save keeps its evidence but loses its link
    const appIds = evidence.map((e) => e.signal_application_id).filter((x): x is string => !!x)
    const urls = new Map((await rowsWhere<{ id: string; job_url: string | null }>(sb, "signal_applications", "id, job_url", "id", appIds)).map((a) => [a.id, a.job_url]))

    const byId = new Map(cos.map((c) => [c.id, c]))
    const home = (id: string) => { let x = id; for (let i = 0; i < 10 && byId.get(x)?.merged_into_id; i++) x = byId.get(x)!.merged_into_id!; return x }
    const ct = new Map<string, number>()
    for (const c of contacts) if (c.company_id) { const id = home(c.company_id); ct.set(id, (ct.get(id) ?? 0) + 1) }
    const closedSet = new Set(closed.map((c) => c.evidence_id))

    const saves: JobSave[] = evidence
      .map((e) => ({ e, co: home(e.company_id) }))
      .filter(({ co }) => byId.get(co)?.status === "active")
      .map(({ e, co }) => ({
        id: e.id, companyId: co, clientId: e.client_profile_id, title: e.job_title, byCoach: e.source === "coach",
        // a coach-added job keeps its own link; a client save's link is on the saved job
        url: e.url ?? (e.signal_application_id ? urls.get(e.signal_application_id) ?? null : null),
        savedAt: e.saved_at, location: e.location, aiCities: e.ai_cities, workMode: e.work_mode,
        // the Role filter skips title-only saves, as on Companies (lib/intel/filters.ts filterRole)
        role: filterRole(e),
      }))

    const jobs: IntelJobRow[] = groupJobs(saves).map(({ companyId, ...j }) => {
      const c = byId.get(companyId)!
      return {
        ...j,
        company: { id: c.id, name: c.name },
        industry: c.industry_tags ?? [],
        contacts: ct.get(c.id) ?? 0,
        closed: j.saveIds.some((id) => closedSet.has(id)),
        search: squash(`${j.title} ${c.name}`),
        metro: c.coach_metro,
      }
    })
    // names for the Client filter and the initials on each row; a deleted client reads "Former client"
    const ids = [...new Set(jobs.flatMap((j) => j.clientIds))]
    const profiles = await rowsWhere<{ id: string; name: string | null; email: string | null }>(sb, "client_profiles", "id, name, email", "id", ids)
    const clientNames: Record<string, string> = Object.fromEntries(ids.map((id) => [id, "Former client"]))
    for (const p of profiles) clientNames[p.id] = p.name?.trim() || p.email || "Unnamed client"
    return withCorsJson(req, { ok: true, jobs, clientNames, readOnly: readOnlyPreview() })
  } catch (err) {
    return fail(req, err)
  }
}
