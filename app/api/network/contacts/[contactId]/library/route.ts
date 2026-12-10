// app/api/network/contacts/[contactId]/library/route.ts
// GET the message library and segments of the board this contact is on, for
// the composer's prefill. Read access, authorised from the contact row's own
// client_profile_id exactly as the contact GET is, never from a URL param.
// An empty library is a normal answer: most boards never imported a workbook.

import { type NextRequest } from "next/server"
import { corsOptionsResponse, withCorsJson } from "../../../../_lib/cors"
import { routeError } from "../../../../_lib/routeError"
import { getSupabaseAdmin } from "@/lib/collab/identity"
import { resolveActor, resolveScope } from "@/lib/collab/scope"
import { loadLibrary } from "@/lib/network-tracker/client-workbook-load"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function OPTIONS(req: NextRequest) { return corsOptionsResponse(req.headers.get("origin")) }

export async function GET(req: NextRequest, { params }: { params: Promise<{ contactId: string }> }) {
  try {
    const { contactId } = await params
    const actor = await resolveActor(req)
    const supabase = getSupabaseAdmin()

    const { data: contact, error } = await supabase
      .from("network_contacts").select("client_profile_id").eq("id", contactId).maybeSingle()
    if (error) throw new Error(`Contact lookup failed: ${error.message}`)
    if (!contact) return withCorsJson(req, { ok: false, error: "Contact not found" }, 404)

    const scope = await resolveScope(supabase, actor, { subject: contact.client_profile_id, require: "read" })
    const { segments, library } = await loadLibrary(supabase, String(scope.subjectId))
    return withCorsJson(req, { ok: true, segments, library }, 200)
  } catch (err: any) {
    return routeError(req, err)
  }
}
