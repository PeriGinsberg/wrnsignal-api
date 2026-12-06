// app/api/coach/intel/jobs/status/route.ts
//
// POST { saveIds, status: "closed" | "open" }: mark an Intel Jobs row's posting
// Closed, or Open again. A row is a group of saves (lib/intel/jobs.ts), so the
// mark is kept per save in intel_job_closed: Closed adds every save of the row,
// Open removes them. Same allowlist as Company Intel.
import { type NextRequest } from "next/server"
import { corsOptionsResponse, withCorsJson } from "../../../../_lib/cors"
import { HttpError } from "@/lib/match/jobQueue"
import { fail, intelCaller } from "../../_shared"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function OPTIONS(req: NextRequest) {
  return corsOptionsResponse(req.headers.get("origin"))
}

export async function POST(req: NextRequest) {
  try {
    const { sb, profileId } = await intelCaller(req)
    const body = await req.json().catch(() => null)
    const ids: string[] = Array.isArray(body?.saveIds) ? body.saveIds : []
    const status = body?.status
    if (!ids.length || ids.length > 500 || !ids.every((x) => typeof x === "string" && UUID.test(x))) throw new HttpError(400, "saveIds: 1 to 500 save ids")
    if (status !== "closed" && status !== "open") throw new HttpError(400, 'status: "closed" or "open"')
    if (status === "closed") {
      const { error } = await sb.from("intel_job_closed").upsert(ids.map((evidence_id) => ({ evidence_id, closed_by: profileId })), { onConflict: "evidence_id", ignoreDuplicates: true })
      if (error) throw new Error(`intel_job_closed: ${error.message}`)
    } else {
      const { error } = await sb.from("intel_job_closed").delete().in("evidence_id", ids)
      if (error) throw new Error(`intel_job_closed: ${error.message}`)
    }
    return withCorsJson(req, { ok: true, status })
  } catch (err) {
    return fail(req, err)
  }
}
