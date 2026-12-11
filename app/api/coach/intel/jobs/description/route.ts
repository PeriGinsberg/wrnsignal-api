// app/api/coach/intel/jobs/description/route.ts
//
// GET ?saves=id,id: the saved job description of an Intel Jobs row, and every
// save behind it (client, date, city, role tag), newest first. Used by the
// Source a Job form when a coach adds the job to a client's tracker from Intel
// Jobs, and by the job panel on the Jobs tab. The newest save that has a
// description wins (JobFit's, else the job board's); null when none was saved. Same allowlist as Company Intel.
import { type NextRequest } from "next/server"
import { corsOptionsResponse, withCorsJson } from "../../../../_lib/cors"
import { HttpError } from "@/lib/match/jobQueue"
import { loadDescriptions } from "@/lib/intel/tagging"
import { fail, intelCaller, rowsWhere } from "../../_shared"
import { htmlToText } from "@/lib/intel/jobs"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type IntelJobSaveDetail = { id: string; client: string; saved_at: string; location: string | null; role_tag: string | null; title_only: boolean }

export async function OPTIONS(req: NextRequest) {
  return corsOptionsResponse(req.headers.get("origin"))
}

export async function GET(req: NextRequest) {
  try {
    const { sb } = await intelCaller(req)
    const ids = (req.nextUrl.searchParams.get("saves") ?? "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 50)
    if (!ids.length || !ids.every((x) => UUID.test(x))) throw new HttpError(400, "saves: comma-separated save ids")
    const { data, error } = await sb.from("intel_job_evidence")
      .select("id, signal_application_id, client_profile_id, saved_at, location, role_tag, title_only, board_description, source").in("id", ids)
    if (error) throw new Error(`intel_job_evidence: ${error.message}`)
    const all = (data ?? []).sort((a, b) => b.saved_at.localeCompare(a.saved_at))
    const rows = all.filter((r) => r.signal_application_id)
    const clientIds = [...new Set(all.map((r) => r.client_profile_id).filter((x): x is string => !!x))]
    const [desc, profiles] = await Promise.all([
      loadDescriptions(sb, rows.map((r) => r.signal_application_id!)),
      rowsWhere<{ id: string; name: string | null; email: string | null }>(sb, "client_profiles", "id, name, email", "id", clientIds),
    ])
    const names = new Map(profiles.map((p) => [p.id, p.name?.trim() || p.email || "Unnamed client"]))
    // JobFit's description first, else the one read back from the job board (20261221), as the tagger does
    const hit = rows.map((r) => desc.get(r.signal_application_id!)).find(Boolean)
      ?? all.map((r) => r.board_description && htmlToText(r.board_description)).find(Boolean) ?? null
    const saves: IntelJobSaveDetail[] = all.map((r) => ({
      // a job a coach added in Intel has no client by design: never "Former client"
      id: r.id, client: r.source === "coach" ? "Added by coach" : (r.client_profile_id && names.get(r.client_profile_id)) || "Former client",
      saved_at: r.saved_at, location: r.location, role_tag: r.role_tag, title_only: r.title_only === true,
    }))
    return withCorsJson(req, { ok: true, description: hit, saves })
  } catch (err) {
    return fail(req, err)
  }
}
