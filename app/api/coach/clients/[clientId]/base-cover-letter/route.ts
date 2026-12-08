// app/api/coach/clients/[clientId]/base-cover-letter/route.ts
//
// The client's base cover letter (coach only). One per client.
//   GET    -> { ok, baseLetter: { letter_text, written_for, source, source_filename, updated_at } | null }
//   PUT    { letter_text, written_for?, source?, source_filename? } -> replaces it
//   DELETE -> removes it
// Upload extraction (.docx/.pdf/.txt) reuses POST /api/resume-upload, which
// returns text and stores nothing; the dashboard then PUTs that text here.

import { type NextRequest } from "next/server"
import { corsOptionsResponse, withCorsJson } from "../../../../_lib/cors"
import { getSupabaseAdmin, resolveCoach, errStatus, UUID_RE } from "../../../../_lib/coachAuth"
import { stripLetterHeader } from "@/lib/coverletter/baseLetterEdit"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const MAX_CHARS = 60000
const SOURCES = new Set(["paste", "docx", "pdf", "txt"])
const COLUMNS = "letter_text, written_for, source, source_filename, updated_at"

// view for reading, full for changing: the same levels the profile route uses.
async function hasAccess(supabase: any, actingIds: string[], clientId: string, level: "view" | "full") {
  const allowed = level === "full" ? ["full"] : ["view", "annotate", "full"]
  const { data, error } = await supabase
    .from("coach_clients")
    .select("access_level")
    .in("coach_profile_id", actingIds)
    .eq("client_profile_id", clientId)
    .eq("status", "active")
  if (error) throw new Error(`coach_clients lookup failed: ${error.message}`)
  return (data ?? []).some((r: any) => allowed.includes(r.access_level))
}

async function guard(req: NextRequest, params: Promise<{ clientId: string }>, level: "view" | "full") {
  const { clientId } = await params
  if (!UUID_RE.test(clientId || "")) return { error: withCorsJson(req, { ok: false, error: "Invalid clientId" }, 400) }
  const coach = await resolveCoach(req)
  if (coach.error) return { error: coach.error }
  const supabase = getSupabaseAdmin()
  if (!(await hasAccess(supabase, coach.delegation.actingIds, clientId, level))) {
    return { error: withCorsJson(req, { ok: false, error: `Forbidden: ${level} access required` }, 403) }
  }
  return { clientId, supabase, coachProfileId: coach.coachProfileId }
}

export async function OPTIONS(req: NextRequest) {
  return corsOptionsResponse(req.headers.get("origin"))
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ clientId: string }> }) {
  try {
    const g = await guard(req, params, "view")
    if (g.error) return g.error
    const { data, error } = await g.supabase
      .from("client_base_cover_letters")
      .select(COLUMNS)
      .eq("client_profile_id", g.clientId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    return withCorsJson(req, { ok: true, baseLetter: data ?? null })
  } catch (e: any) {
    return withCorsJson(req, { ok: false, error: e?.message || String(e) }, errStatus(e))
  }
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ clientId: string }> }) {
  try {
    const g = await guard(req, params, "full")
    if (g.error) return g.error
    const body = await req.json().catch(() => null)
    // The contact header and date are dropped: the generated letter uses the
    // profile's contact details and today's date.
    const letter = typeof body?.letter_text === "string" ? stripLetterHeader(body.letter_text) : ""
    if (!letter) return withCorsJson(req, { ok: false, error: "letter_text is required" }, 400)
    if (letter.length > MAX_CHARS) {
      return withCorsJson(req, { ok: false, error: `Letter is too long (max ${MAX_CHARS} characters)` }, 400)
    }
    const source = SOURCES.has(body?.source) ? body.source : "paste"
    const writtenFor = typeof body?.written_for === "string" && body.written_for.trim() ? body.written_for.trim().slice(0, 200) : null
    const filename =
      source !== "paste" && typeof body?.source_filename === "string" ? body.source_filename.trim().slice(0, 255) || null : null
    const { data, error } = await g.supabase
      .from("client_base_cover_letters")
      .upsert(
        {
          client_profile_id: g.clientId,
          letter_text: letter,
          written_for: writtenFor,
          source,
          source_filename: filename,
          updated_by: g.coachProfileId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "client_profile_id" },
      )
      .select(COLUMNS)
      .single()
    if (error) throw new Error(error.message)
    return withCorsJson(req, { ok: true, baseLetter: data })
  } catch (e: any) {
    return withCorsJson(req, { ok: false, error: e?.message || String(e) }, errStatus(e))
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ clientId: string }> }) {
  try {
    const g = await guard(req, params, "full")
    if (g.error) return g.error
    const { error } = await g.supabase.from("client_base_cover_letters").delete().eq("client_profile_id", g.clientId)
    if (error) throw new Error(error.message)
    return withCorsJson(req, { ok: true, baseLetter: null })
  } catch (e: any) {
    return withCorsJson(req, { ok: false, error: e?.message || String(e) }, errStatus(e))
  }
}
