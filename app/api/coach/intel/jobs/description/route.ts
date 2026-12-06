// app/api/coach/intel/jobs/description/route.ts
//
// GET ?saves=id,id: the saved job description of an Intel Jobs row, for the
// Source a Job form when a coach adds the job to a client's tracker from Intel
// Jobs. The newest save that has a description wins. Same allowlist as
// Company Intel.
import { type NextRequest } from "next/server"
import { corsOptionsResponse, withCorsJson } from "../../../../_lib/cors"
import { HttpError } from "@/lib/match/jobQueue"
import { loadDescriptions } from "@/lib/intel/tagging"
import { fail, intelCaller } from "../../_shared"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function OPTIONS(req: NextRequest) {
  return corsOptionsResponse(req.headers.get("origin"))
}

export async function GET(req: NextRequest) {
  try {
    const { sb } = await intelCaller(req)
    const ids = (req.nextUrl.searchParams.get("saves") ?? "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 50)
    if (!ids.length || !ids.every((x) => UUID.test(x))) throw new HttpError(400, "saves: comma-separated save ids")
    const { data, error } = await sb.from("intel_job_evidence").select("id, signal_application_id, saved_at").in("id", ids)
    if (error) throw new Error(`intel_job_evidence: ${error.message}`)
    const rows = (data ?? []).filter((r) => r.signal_application_id).sort((a, b) => b.saved_at.localeCompare(a.saved_at))
    const desc = await loadDescriptions(sb, rows.map((r) => r.signal_application_id!))
    const hit = rows.map((r) => desc.get(r.signal_application_id!)).find(Boolean) ?? null
    return withCorsJson(req, { ok: true, description: hit })
  } catch (err) {
    return fail(req, err)
  }
}
