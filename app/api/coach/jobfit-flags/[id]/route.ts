// app/api/coach/jobfit-flags/[id]/route.ts
//
//   GET    one flag in full (job description, both results): the flags page's
//          detail view and the Source-a-Job prefill for "Send to client"
//   PATCH  status, a Re-run result, or mark sent

import { type NextRequest } from "next/server"
import { corsOptionsResponse, withCorsJson } from "../../../_lib/cors"
import { resolveCoach, getSupabaseAdmin, errStatus, UUID_RE } from "../../../_lib/coachAuth"
import { practiceCoachIds } from "@/lib/collab/delegation"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const STATUSES = ["new", "working", "fixed", "not_a_bug"]

export async function OPTIONS(req: NextRequest) {
  return corsOptionsResponse(req.headers.get("origin"))
}

// The flag, if someone in the caller's practice raised it; else null.
async function loadFlag(req: NextRequest, id: string) {
  const auth = await resolveCoach(req)
  if (auth.error) return { error: auth.error }
  if (!UUID_RE.test(id)) return { error: withCorsJson(req, { ok: false, error: "Not found" }, 404) }
  const supabase = getSupabaseAdmin()
  const coachIds = await practiceCoachIds(supabase, auth.delegation)
  const { data, error } = await supabase.from("jobfit_flags").select("*").eq("id", id).maybeSingle()
  if (error) throw new Error(`jobfit_flags read failed: ${error.message}`)
  if (!data || !coachIds.includes(data.flagged_by_profile_id)) {
    return { error: withCorsJson(req, { ok: false, error: "Not found" }, 404) }
  }
  return { flag: data, supabase }
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const r = await loadFlag(req, id)
    if (r.error) return r.error
    return withCorsJson(req, { ok: true, flag: r.flag })
  } catch (e: any) {
    return withCorsJson(req, { ok: false, error: e?.message || String(e) }, errStatus(e))
  }
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const r = await loadFlag(req, id)
    if (r.error) return r.error

    const body = await req.json().catch(() => null)
    if (!body || typeof body !== "object") return withCorsJson(req, { ok: false, error: "Invalid JSON body" }, 400)

    const now = new Date().toISOString()
    const patch: Record<string, unknown> = { updated_at: now }
    if (body.status !== undefined) {
      if (!STATUSES.includes(body.status)) return withCorsJson(req, { ok: false, error: "Invalid status" }, 400)
      patch.status = body.status
    }
    if (body.latest_result_json && typeof body.latest_result_json === "object") {
      patch.latest_result_json = body.latest_result_json
      patch.rerun_at = now
    }
    if (body.sent === true) patch.sent_at = now
    if (Object.keys(patch).length === 1) return withCorsJson(req, { ok: false, error: "Nothing to update" }, 400)

    const { data, error } = await r.supabase.from("jobfit_flags").update(patch).eq("id", id).select("*").single()
    if (error) throw new Error(`jobfit_flags update failed: ${error.message}`)
    return withCorsJson(req, { ok: true, flag: data })
  } catch (e: any) {
    return withCorsJson(req, { ok: false, error: e?.message || String(e) }, errStatus(e))
  }
}
