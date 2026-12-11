// app/api/coach/intel/companies/route.ts
//
// GET: every shared company (intel_companies) for the Company Intel list, with
// its counts: saved jobs we have proof of, clients, contacts, last seen. Merged
// and inactive companies are left out. One response (about 2,500 companies on
// prod); the page searches and pages in the browser. `search` is every
// normalized spelling we hold, so "Tapestry, Inc." finds Tapestry.
// `savedJobs` carries each saved job's role tag, regions, metros and date for the
// filters (lib/intel/filters.ts); regions come from lib/intel/regions.ts.
// `metro` and `byCoach`: a company a coach added in Intel (20261225) carries its
// own metro for the Metro filter, and shows the "Added by coach" chip.
import { type NextRequest } from "next/server"
import { corsOptionsResponse, withCorsJson } from "../../../_lib/cors"
import { all } from "@/lib/intel/plan"
import { jobMetros, jobRegions } from "@/lib/intel/regions"
import { filterRole, type FilterJob } from "@/lib/intel/filters"
import { fail, intelCaller } from "../_shared"
import { readOnlyPreview } from "@/lib/readOnlyPreview"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

export type IntelListCompany = {
  id: string; name: string; industry: string[]; jobs: number; clients: number; contacts: number; lastSeen: string | null; search: string
  savedJobs: FilterJob[]
  metro: string | null
  byCoach: boolean
}

export async function OPTIONS(req: NextRequest) {
  return corsOptionsResponse(req.headers.get("origin"))
}

export async function GET(req: NextRequest) {
  try {
    const { sb } = await intelCaller(req)
    const [cos, aliases, evidence, contacts] = await Promise.all([
      all<{ id: string; name: string; name_norm: string; industry_tags: string[] | null; merged_into_id: string | null; status: string; coach_metro: string | null; source: string }>(
        sb, "intel_companies", "id, name, name_norm, industry_tags, merged_into_id, status, coach_metro, source"),
      all<{ company_id: string; alias_norm: string }>(sb, "intel_company_aliases", "id, company_id, alias_norm"),
      all<{ company_id: string; client_profile_id: string | null; saved_at: string; role_tag: string | null; title_only: boolean | null; ai_cities: string[] | null; location: string | null; work_mode: string | null }>(
        sb, "intel_job_evidence", "id, company_id, client_profile_id, saved_at, role_tag, title_only, ai_cities, location, work_mode"),
      all<{ company_id: string | null }>(sb, "intel_contacts", "id, company_id"),
    ])
    // A merged company's rows count for the company it was merged into (merges
    // are a pointer: 20261208_intel_database.sql), followed to the end of a chain.
    const mergedInto = new Map(cos.filter((c) => c.merged_into_id).map((c) => [c.id, c.merged_into_id!]))
    const home = (id: string) => { let x = id; for (let i = 0; i < 10 && mergedInto.has(x); i++) x = mergedInto.get(x)!; return x }
    const spell = new Map<string, Set<string>>()
    const addSpell = (id: string, n: string) => { const s = spell.get(id) ?? new Set(); s.add(n); spell.set(id, s) }
    for (const a of aliases) addSpell(home(a.company_id), a.alias_norm)
    for (const c of cos) if (c.merged_into_id) addSpell(home(c.id), c.name_norm)
    const ev = new Map<string, { jobs: number; clients: Set<string>; last: string; saved: FilterJob[] }>()
    for (const e of evidence) {
      const id = home(e.company_id)
      const x = ev.get(id) ?? { jobs: 0, clients: new Set<string>(), last: "", saved: [] }
      x.jobs++
      x.saved.push({ role: filterRole(e), regions: jobRegions(e), metros: jobMetros(e), saved: e.saved_at })
      if (e.client_profile_id) x.clients.add(e.client_profile_id)
      if (e.saved_at > x.last) x.last = e.saved_at
      ev.set(id, x)
    }
    const ct = new Map<string, number>()
    for (const c of contacts) if (c.company_id) { const id = home(c.company_id); ct.set(id, (ct.get(id) ?? 0) + 1) }

    const companies: IntelListCompany[] = cos
      .filter((c) => !c.merged_into_id && c.status === "active")
      .map((c) => {
        const x = ev.get(c.id)
        return {
          id: c.id, name: c.name, industry: c.industry_tags ?? [],
          jobs: x?.jobs ?? 0, clients: x?.clients.size ?? 0, contacts: ct.get(c.id) ?? 0, lastSeen: x?.last || null,
          search: [c.name_norm, ...(spell.get(c.id) ?? [])].join(" | "),
          savedJobs: x?.saved ?? [],
          metro: c.coach_metro, byCoach: c.source === "coach",
        }
      })
      .sort((a, b) => b.jobs - a.jobs || b.contacts - a.contacts || a.name.localeCompare(b.name))
    return withCorsJson(req, { ok: true, companies, readOnly: readOnlyPreview() })
  } catch (err) {
    return fail(req, err)
  }
}
