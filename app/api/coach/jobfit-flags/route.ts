// app/api/coach/jobfit-flags/route.ts
//
// JobFit Flags. A coach flags a Source-a-Job result they think is wrong.
//   POST  save a snapshot (no tracker row, no client email) and email Peri
//   GET   every flag raised by anyone in the caller's practice, newest first
//         (a delegate sees her principal's flags and the reverse)

import { type NextRequest } from "next/server"
import { corsOptionsResponse, withCorsJson } from "../../_lib/cors"
import { resolveCoach, getSupabaseAdmin, errStatus } from "../../_lib/coachAuth"
import { practiceCoachIds } from "@/lib/collab/delegation"
import { verifyCoachAccess } from "@/lib/collab/access"
import { sendJobfitFlagAlert } from "@/lib/email/sendJobfitFlagAlert"
import { getAppUrl } from "@/lib/urls"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function OPTIONS(req: NextRequest) {
  return corsOptionsResponse(req.headers.get("origin"))
}

export async function POST(req: NextRequest) {
  try {
    const auth = await resolveCoach(req)
    if (auth.error) return auth.error
    const supabase = getSupabaseAdmin()

    const body = await req.json().catch(() => null)
    if (!body || typeof body !== "object") return withCorsJson(req, { ok: false, error: "Invalid JSON body" }, 400)

    const clientProfileId = String(body.client_profile_id || "").trim()
    const jobTitle = String(body.job_title || "").trim()
    const companyName = String(body.company_name || "").trim()
    const jobDescription = String(body.job_description || "").trim()
    if (!clientProfileId || !jobTitle || !companyName || !jobDescription) {
      return withCorsJson(req, { ok: false, error: "client, job title, company and job description are required" }, 400)
    }

    const access = await verifyCoachAccess(auth.coachProfileId, clientProfileId, "view", supabase)
    if (!access) return withCorsJson(req, { ok: false, error: "Forbidden: no access to this client" }, 403)

    const result = body.result_json && typeof body.result_json === "object" ? body.result_json : null
    const scoreRaw = Number(result?.score)
    const row = {
      client_profile_id: clientProfileId,
      flagged_by_profile_id: auth.coachProfileId,
      persona_id: body.persona_id ? String(body.persona_id) : null,
      job_title: jobTitle,
      company_name: companyName,
      job_url: body.job_url ? String(body.job_url).trim() || null : null,
      job_description: jobDescription,
      result_json: result,
      decision: result?.decision ? String(result.decision) : null,
      score: Number.isFinite(scoreRaw) ? Math.round(scoreRaw) : null,
      note: body.note ? String(body.note).trim() || null : null,
    }

    const { data: flag, error } = await supabase.from("jobfit_flags").insert(row).select("id, flag_number").single()
    if (error) throw new Error(`jobfit_flags insert failed: ${error.message}`)

    // The flag is saved either way; a failed email is logged, not returned.
    try {
      const { data: people } = await supabase
        .from("client_profiles")
        .select("id, name, email")
        .in("id", [clientProfileId, auth.coachProfileId])
      const nameOf = (id: string) => {
        const p = (people ?? []).find((x: any) => x.id === id)
        return (p?.name || p?.email || "Unknown") as string
      }
      await sendJobfitFlagAlert({
        flagId: flag.id,
        flagNumber: flag.flag_number,
        flaggedBy: nameOf(auth.coachProfileId),
        clientName: nameOf(clientProfileId),
        jobTitle,
        companyName,
        jobUrl: row.job_url,
        decision: row.decision,
        score: row.score,
        note: row.note,
        pageUrl: `${getAppUrl(req)}/dashboard/coach/jobfit-flags?flag=${flag.id}`,
      })
    } catch (e: any) {
      console.error("[jobfit-flags] alert email failed:", e?.message || e)
    }

    return withCorsJson(req, { ok: true, id: flag.id, flag_number: flag.flag_number })
  } catch (e: any) {
    return withCorsJson(req, { ok: false, error: e?.message || String(e) }, errStatus(e))
  }
}

export async function GET(req: NextRequest) {
  try {
    const auth = await resolveCoach(req)
    if (auth.error) return auth.error
    const supabase = getSupabaseAdmin()

    const coachIds = await practiceCoachIds(supabase, auth.delegation)
    const { data: flags, error } = await supabase
      .from("jobfit_flags")
      .select("id, flag_number, client_profile_id, flagged_by_profile_id, persona_id, job_title, company_name, job_url, decision, score, note, status, rerun_at, latest_result_json, sent_at, created_at, updated_at")
      .in("flagged_by_profile_id", coachIds)
      .order("created_at", { ascending: false })
      .limit(500)
    if (error) throw new Error(`jobfit_flags read failed: ${error.message}`)

    const ids = Array.from(new Set((flags ?? []).flatMap((f: any) => [f.client_profile_id, f.flagged_by_profile_id]).filter(Boolean)))
    const { data: people } = ids.length
      ? await supabase.from("client_profiles").select("id, name, email").in("id", ids)
      : { data: [] as any[] }
    const nameOf = (id: string | null) => {
      const p = (people ?? []).find((x: any) => x.id === id)
      return (p?.name || p?.email || "Unknown") as string
    }

    const out = (flags ?? []).map((f: any) => {
      const { latest_result_json, ...rest } = f
      return {
        ...rest,
        client_name: nameOf(f.client_profile_id),
        flagged_by_name: nameOf(f.flagged_by_profile_id),
        latest_decision: latest_result_json?.decision ?? null,
        latest_score: latest_result_json?.score ?? null,
      }
    })
    return withCorsJson(req, { ok: true, flags: out })
  } catch (e: any) {
    return withCorsJson(req, { ok: false, error: e?.message || String(e) }, errStatus(e))
  }
}
