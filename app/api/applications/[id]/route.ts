// app/api/applications/[id]/route.ts
import { type NextRequest } from "next/server"
import { createClient } from "@supabase/supabase-js"
import { corsOptionsResponse, withCorsJson } from "../../_lib/cors"
import { logStatusChange } from "../../_lib/applicationStatusHistory"
import { linkIfNetworkingOnly } from "@/lib/network-tracker/networking-only"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

function getSupabaseAdmin() {
  const url = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY")
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

function getBearerToken(req: Request) {
  const h = req.headers.get("authorization") || ""
  const m = h.match(/^Bearer\s+(.+)$/i)
  const token = m?.[1]?.trim()
  if (!token) throw new Error("Unauthorized: missing bearer token")
  return token
}

async function getAuthedUser(req: Request) {
  const token = getBearerToken(req)
  const supabase = getSupabaseAdmin()
  const { data, error } = await supabase.auth.getUser(token)
  if (error || !data?.user?.id) throw new Error("Unauthorized: invalid token")
  return {
    userId: data.user.id,
    email: (data.user.email ?? "").trim().toLowerCase() || null,
  }
}

async function getProfileId(userId: string, email: string | null) {
  const supabase = getSupabaseAdmin()
  const { data, error } = await supabase
    .from("client_profiles")
    .select("id, user_id")
    .eq("user_id", userId)
    .maybeSingle()
  if (error) throw new Error(`Profile lookup failed: ${error.message}`)
  if (data) return data.id as string

  if (email) {
    const { data: byEmail, error: emailErr } = await supabase
      .from("client_profiles")
      .select("id, user_id")
      .eq("email", email)
      .maybeSingle()
    if (emailErr) throw new Error(`Profile email lookup failed: ${emailErr.message}`)
    if (byEmail) {
      if (byEmail.user_id !== userId) {
        const { error: attachErr } = await supabase
          .from("client_profiles")
          .update({ user_id: userId, updated_at: new Date().toISOString() })
          .eq("id", byEmail.id)
        if (attachErr) throw new Error(`Profile attach failed: ${attachErr.message}`)
      }
      return byEmail.id as string
    }
  }

  throw new Error("Profile not found")
}

export async function OPTIONS(req: NextRequest) {
  return corsOptionsResponse(req.headers.get("origin"))
}

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { userId, email } = await getAuthedUser(req)
    const profileId = await getProfileId(userId, email)
    const { id: appId } = await params
    const supabase = getSupabaseAdmin()

    // Verify ownership and capture pre-update status for the history log
    const { data: existing, error: lookupErr } = await supabase
      .from("signal_applications")
      .select("id, profile_id, application_status")
      .eq("id", appId)
      .maybeSingle()

    if (lookupErr) throw new Error(`Application lookup failed: ${lookupErr.message}`)
    if (!existing) return withCorsJson(req, { error: "Application not found" }, 404)
    if (existing.profile_id !== profileId) {
      return withCorsJson(req, { error: "Not authorized to modify this application" }, 403)
    }

    const body = await req.json().catch(() => null)
    if (!body || typeof body !== "object") {
      return withCorsJson(req, { error: "Invalid JSON body" }, 400)
    }

    // Allow-list: only these user-editable columns are accepted. Anything
    // else in the request body (e.g. GET-side enrichment fields like
    // coach_annotations, interview_count, persona_name, signal_interviews)
    // is silently ignored. Mirrors the POST handler's optional[] list and
    // adds company_name + job_title which are editable via the edit form
    // (users correct extraction garbage there). Adding a new editable
    // field requires adding it here AND to the editor UI.
    const ALLOWED_UPDATE_FIELDS = [
      "company_name", "job_title",
      "location", "job_url", "application_location",
      "application_status", "applied_date", "date_posted",
      "interest_level", "cover_letter_submitted", "referral",
      "notes", "persona_id",
    ] as const

    const updates: Record<string, any> = {}
    for (const key of ALLOWED_UPDATE_FIELDS) {
      if (body[key] !== undefined) updates[key] = body[key]
    }
    updates.updated_at = new Date().toISOString()

    const { data: updated, error: updateErr } = await supabase
      .from("signal_applications")
      .update(updates)
      .eq("id", appId)
      .select("*")
      .single()

    if (updateErr) throw new Error(`Application update failed: ${updateErr.message}`)

    // Status history: log only when application_status actually changed.
    // Helper is a no-op if from_status === to_status.
    await logStatusChange(
      supabase,
      appId,
      existing.application_status,
      updated.application_status,
      profileId
    )

    const link = await linkIfNetworkingOnly(supabase, {
      profileId, applicationId: appId,
      fromStatus: existing.application_status, toStatus: updated.application_status,
      createdBy: { created_by_role: "client", created_by_id: profileId },
    })
    if (link?.state === "linked") updated.company_id = link.company.id

    return withCorsJson(req, { ok: true, application: updated })
  } catch (err: any) {
    const msg = err?.message || String(err)
    const status = msg.toLowerCase().includes("unauthorized") ? 401 : 500
    return withCorsJson(req, { ok: false, error: msg }, status)
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { userId, email } = await getAuthedUser(req)
    const profileId = await getProfileId(userId, email)
    const { id: appId } = await params
    const supabase = getSupabaseAdmin()

    const { data: existing, error: lookupErr } = await supabase
      .from("signal_applications")
      .select("id, profile_id")
      .eq("id", appId)
      .maybeSingle()

    if (lookupErr) throw new Error(`Application lookup failed: ${lookupErr.message}`)
    if (!existing) return withCorsJson(req, { error: "Application not found" }, 404)
    if (existing.profile_id !== profileId) {
      return withCorsJson(req, { error: "Not authorized to delete this application" }, 403)
    }

    const { error: deleteErr } = await supabase
      .from("signal_applications")
      .delete()
      .eq("id", appId)

    if (deleteErr) throw new Error(`Application delete failed: ${deleteErr.message}`)

    return withCorsJson(req, { ok: true, deleted: appId })
  } catch (err: any) {
    const msg = err?.message || String(err)
    const status = msg.toLowerCase().includes("unauthorized") ? 401 : 500
    return withCorsJson(req, { ok: false, error: msg }, status)
  }
}
